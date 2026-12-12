import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  type AccessibilitySettings,
  type BossDeathFxController,
  type BossDeathStepFeedback,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (tracks WebGL tris, Canvas2D fillPath/strokePath,
// fillStyle counts, and orphan fillStyle — including trailing pendingFillStyle)
// ---------------------------------------------------------------------------

interface DrawOp {
  op: 'rect' | 'tri' | 'strokeRect' | 'strokePath' | 'fillPath';
  color: number;
  alpha: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  lineWidth?: number;
}

const { MockSceneBase, MockGraphics } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this {
      return this.on(ev, fn);
    }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class MockText {
    public text: string;
    public color: string;
    public visible = true;
    public depth = 0;
    public width = 64;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
      this.color = typeof style.color === 'string' ? style.color : '#ffffff';
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this {
      this.color = c;
      this.style.color = c;
      return this;
    }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      if (typeof s.color === 'string') this.color = s.color;
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setStroke(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class MockGraphics {
    public ops: DrawOp[] = [];
    public fillStyleCalls: Array<{ color: number; alpha: number }> = [];
    public lastFillColor = 0;
    public lastFillAlpha = 1;
    public lastLineColor = 0;
    public lastLineAlpha = 1;
    public lastLineWidth = 1;
    public strokePathCount = 0;
    public pendingFillStyle = false;
    public orphanFillStyleCount = 0;
    public fillTriangle?: (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => MockGraphics;

    public constructor(enableFastTri = true) {
      if (enableFastTri) {
        this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
          this.pendingFillStyle = false;
          this.ops.push({
            op: 'tri',
            color: this.lastFillColor,
            alpha: this.lastFillAlpha,
            x: x0,
            y: y0,
            x1,
            y1,
            x2,
            y2,
          });
          return this;
        };
      }
    }

    public getTotalOrphanFillStyles(): number {
      return this.orphanFillStyleCount + (this.pendingFillStyle ? 1 : 0);
    }

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops = [];
      this.fillStyleCalls = [];
      this.strokePathCount = 0;
      this.pendingFillStyle = false;
      this.orphanFillStyleCount = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      if (this.pendingFillStyle) {
        this.orphanFillStyleCount += 1;
      }
      this.pendingFillStyle = true;
      this.lastFillColor = color;
      this.lastFillAlpha = alpha;
      this.fillStyleCalls.push({ color, alpha });
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.lastLineWidth = width;
      this.lastLineColor = color;
      this.lastLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.pendingFillStyle = false;
      this.ops.push({
        op: 'rect',
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({
        op: 'strokeRect',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
        x,
        y,
        w,
        h,
        lineWidth: this.lastLineWidth,
      });
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCount += 1;
      this.ops.push({
        op: 'strokePath',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
        lineWidth: this.lastLineWidth,
      });
      return this;
    }
    public fillPath(): this {
      this.pendingFillStyle = false;
      this.ops.push({
        op: 'fillPath',
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
      });
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly time = { now: 1000 };
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new MockGraphics(true),
      text: (x: number, y: number, t: string, s?: Record<string, unknown>) =>
        new MockText(x, y, t, s),
      image: () => new StubImage(),
    };
    public readonly input = Object.assign(new Emitter(), {
      keyboard: {
        addKey: (code: number) => {
          const k = new StubKey();
          this.keysByCode.set(code, k);
          return k;
        },
      },
      activePointer: { x: 270, y: 400, isDown: false },
    });
    public readonly game = { canvas: { style: {} } };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, MockGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          ENTER: 13,
          ESC: 27,
          P: 80,
          M: 77,
          V: 86,
          B: 66,
          R: 82,
          H: 72,
          U: 85,
          Q: 81,
          E: 69,
          A: 65,
          D: 68,
          W: 87,
          S: 83,
          LEFT: 37,
          RIGHT: 39,
          UP: 38,
          DOWN: 40,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          SEVEN: 55,
          EIGHT: 56,
          NINE: 57,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: {
      Events: {
        PAUSE: 'pause',
        SHUTDOWN: 'shutdown',
        DESTROY: 'destroy',
      },
    },
  },
}));

import { AshtideScene, lerpColorMonotonic } from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Helpers & Probe Types
// ---------------------------------------------------------------------------

const BOSS_RING_BACKING_COLOR = 0x0d1015;
const ASPHALT_HEX = 0x25282f;
const ROAD_BOUNDS = { left: 50, right: 490, top: 66, bottom: DEFENSE_LINE_Y };

interface SceneProbe {
  sim: SimState;
  worldGfx: InstanceType<typeof MockGraphics>;
  fxGfx: InstanceType<typeof MockGraphics>;
  hudGfx: InstanceType<typeof MockGraphics>;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  bossLawBadgeVisible: boolean;
  bossBarBoundsApplied: boolean;
  bossDeathFx: BossDeathFxController;
  bossDeathFxSecondary: BossDeathFxController;
  lastBossDeathFeedback: BossDeathStepFeedback | null;
  lastBossDeathFeedbackSecondary: BossDeathStepFeedback | null;
  bossDeathCompositeFlashAlpha: number;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (
    effDtMs: number,
    rawDtMs: number,
    hitstopMs: number,
    strobeDtMs?: number,
    nonCombatStrobeDecayMs?: number,
  ) => void;
  syncActiveBossDeathFxAccessibility: () => void;
  drawBossDeathExplosions: (fx: InstanceType<typeof MockGraphics>, flashVisible: boolean) => void;
  drawAsher: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura?: boolean,
  ) => void;
  drawTetherAnchorHalo: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    drawX: number,
    drawY: number,
    flashVisible: boolean,
  ) => void;
  resetBossDeathFxState: () => void;
}

const mountedScenes: AshtideScene[] = [];

function mountScene(
  enableFastTri = true,
  initialReducedMotion = false,
): {
  scene: AshtideScene;
  s: SceneProbe;
  fireMatchMediaChange: (matches: boolean) => void;
} {
  let listener: ((ev?: { readonly matches?: boolean }) => void) | null = null;
  const mediaQuery = {
    matches: initialReducedMotion,
    addEventListener: (_type: string, fn: (ev?: { readonly matches?: boolean }) => void) => {
      listener = fn;
    },
    removeEventListener: () => {
      listener = null;
    },
  };
  vi.stubGlobal('window', {
    matchMedia: () => mediaQuery,
    addEventListener: () => {},
    removeEventListener: () => {},
  });

  const scene = new AshtideScene();
  mountedScenes.push(scene);
  scene.create();
  const s = scene as unknown as SceneProbe;
  if (!enableFastTri) {
    s.worldGfx = new MockGraphics(false);
    s.fxGfx = new MockGraphics(false);
    s.hudGfx = new MockGraphics(false);
  }
  s.sim.phase = 'combat';
  s.sim.tide = 20;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
  return {
    scene,
    s,
    fireMatchMediaChange: (matches: boolean) => {
      mediaQuery.matches = matches;
      listener?.({ matches });
    },
  };
}

afterEach(() => {
  for (const sc of mountedScenes.splice(0, mountedScenes.length)) {
    try {
      (sc as unknown as { events?: { emit: (ev: string) => void } }).events?.emit('shutdown');
    } catch {
      // ignore teardown errors
    }
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeBossKillEvent(
  id: number,
  kind: string,
  x: number,
  y: number,
  radius = 44,
): SimEvent {
  return {
    type: 'kill',
    tick: 100,
    targetId: id,
    kind,
    x,
    y,
    radius,
    angle: 0,
    overkillDamage: 0,
    isCrit: false,
    isBoss: true,
    isSplit: false,
    reward: 350,
  };
}

function makeAshencrown(formIndex: 1 | 2 | 3, overrides: Partial<Asher> = {}): Asher {
  return {
    id: 6700 + formIndex,
    archetype: 'warden',
    kind: 'tidebringer-ashencrown',
    tidebringerId: 'tidebringer-ashencrown',
    isBoss: true,
    formIndex,
    x: TURRET_X,
    y: 340,
    vx: 0,
    vy: 14,
    radius: 36,
    hp: 6000,
    maxHp: 7200,
    armor: 8,
    shield: 0,
    maxShield: 0,
    reward: 400,
    attackDamage: 24,
    attackCooldownTicks: 60,
    attackTimerTicks: 0,
    hitFlashTicks: 0,
    entranceComplete: true,
    ...overrides,
  } as Asher;
}

function makeIronspine(formIndex: 1 | 2 | 3, overrides: Partial<Asher> = {}): Asher {
  return {
    id: 6800 + formIndex,
    archetype: 'warden',
    kind: 'tidebringer-ironspine',
    tidebringerId: 'tidebringer-ironspine',
    isBoss: true,
    formIndex,
    x: TURRET_X,
    y: 340,
    vx: 0,
    vy: 16,
    radius: 36,
    hp: 1500,
    maxHp: 2000,
    armor: 8,
    shield: 0,
    maxShield: 0,
    reward: 120,
    attackDamage: 18,
    attackCooldownTicks: 60,
    attackTimerTicks: 0,
    hitFlashTicks: 0,
    entranceComplete: true,
    ...overrides,
  } as Asher;
}

function makeTetherEscort(id: number, bossId: number, x: number, y: number): Asher {
  return {
    id,
    archetype: 'crawler',
    kind: 'fissure-husk',
    name: '裂隙壳体',
    summonerBossId: bossId,
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 28,
    radius: 16,
    hp: 120,
    maxHp: 120,
    armor: 0,
    hardness: 0,
    speed: 28,
    contactDamage: 8,
    shield: 0,
    maxShield: 0,
    reward: 10,
    hitFlashMs: 0,
  } as unknown as Asher;
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * inv);
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * inv);
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * inv);
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function relativeLuminance(hex: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin((hex >>> 16) & 0xff) + 0.7152 * lin((hex >>> 8) & 0xff) + 0.0722 * lin(hex & 0xff);
}

function triCenterDist(op: DrawOp, cx: number, cy: number): number {
  const mx = ((op.x ?? cx) + (op.x1 ?? cx) + (op.x2 ?? cx)) / 3;
  const my = ((op.y ?? cy) + (op.y1 ?? cy) + (op.y2 ?? cy)) / 3;
  return Math.hypot(mx - cx, my - cy);
}

// ===========================================================================
// 1. [@tide-core R121b-4 · P1] Boss Death FX reducedMotion Compliance
// ===========================================================================

describe('1. [@tide-core R121b-4 · P1] Boss Death FX reducedMotion flash compliance', () => {
  it('suppresses Boss death flash & central 0xfef08a core glow under prefersReducedMotion OR accessibility.reducedMotion across trigger, update, sync & direct draw while preserving crisp 0xd4a56a silhouette rings', () => {
    for (const mode of [
      { label: 'prefersReducedMotion=true', prefers: true, a11yRm: false },
      { label: 'accessibility.reducedMotion=true', prefers: false, a11yRm: true },
    ]) {
      const { s } = mountScene(true, mode.prefers);
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: mode.a11yRm,
      };
      s.prefersReducedMotion = mode.prefers;

      s.sim.tick = 100;
      s.consumeSimEvents([makeBossKillEvent(67001, 'tidebringer-ashencrown', 270, 380, 48)]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0, `${mode.label}: trigger suppresses coreGlowAlpha`).toBe(0);
      expect(
        s.lastBossDeathFeedback?.nonFlashCueAlpha ?? 0,
        `${mode.label}: trigger preserves non-flash silhouette cue`,
      ).toBeGreaterThan(0.5);

      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0, `${mode.label}: update suppresses coreGlowAlpha`).toBe(0);
      const rings = s.bossDeathFx.getActiveRingsView();
      expect(rings.length).toBeGreaterThan(0);
      expect(rings.every((r) => r.isNonFlashSilhouette), `${mode.label}: shock rings use steady silhouette`).toBe(true);

      s.fxGfx.clear();
      s.drawBossDeathExplosions(s.fxGfx, true);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(s.fxGfx.getTotalOrphanFillStyles()).toBe(0);
      expect(s.bossDeathCompositeFlashAlpha, `${mode.label}: composite flash alpha === 0`).toBe(0);
      expect(
        s.fxGfx.ops.some((o) => o.color === 0xfef08a),
        `${mode.label}: ZERO 0xfef08a bright central core glow`,
      ).toBe(false);
      expect(
        s.fxGfx.ops.some((o) => o.color === 0xfbbf24),
        `${mode.label}: ZERO 0xfbbf24 Flash-ON blast rim`,
      ).toBe(false);
      // Preserves non-flash charred core (0x3b2f26) + dark-backed steady amber silhouette rings (0xd4a56a)
      expect(s.fxGfx.ops.some((o) => o.color === 0x3b2f26), `${mode.label}: charred core disk rendered`).toBe(true);
      expect(
        s.fxGfx.ops.some((o) => o.color === BOSS_DEATH_NON_FLASH_RING_COLOR),
        `${mode.label}: crisp 0xd4a56a non-flash silhouette rings preserved`,
      ).toBe(true);
    }
  });

  it('toggling OS matchMedia reducedMotion mid-death immediately invokes syncActiveBossDeathFxAccessibility across BOTH dual slots and suppresses flash on the next draw', () => {
    const { s, fireMatchMediaChange } = mountScene(true, false);
    s.sim.tick = 120;
    s.consumeSimEvents([
      makeBossKillEvent(67011, 'tidebringer-veilcaster', 170, 310, 44),
      makeBossKillEvent(67012, 'tidebringer-ashencrown', 370, 460, 48),
    ]);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0).toBeGreaterThan(0.3);
    expect(s.lastBossDeathFeedbackSecondary?.coreGlowAlpha ?? 0).toBeGreaterThan(0.3);

    // Mid-death OS toggle to reducedMotion=true
    fireMatchMediaChange(true);
    expect(s.prefersReducedMotion).toBe(true);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0, 'slot0 coreGlowAlpha drops immediately to 0').toBe(0);
    expect(s.lastBossDeathFeedbackSecondary?.coreGlowAlpha ?? 0, 'slot1 coreGlowAlpha drops immediately to 0').toBe(0);
    expect(s.lastBossDeathFeedback?.nonFlashCueAlpha ?? 0).toBeGreaterThan(0.5);
    expect(s.lastBossDeathFeedbackSecondary?.nonFlashCueAlpha ?? 0).toBeGreaterThan(0.5);

    s.fxGfx.clear();
    s.drawBossDeathExplosions(s.fxGfx, true);
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
    expect(s.fxGfx.ops.some((o) => o.color === 0xfef08a)).toBe(false);
    expect(s.fxGfx.ops.some((o) => o.color === BOSS_DEATH_NON_FLASH_RING_COLOR)).toBe(true);

    // Mid-death OS toggle back to reducedMotion=false restores Flash-ON cleanly
    fireMatchMediaChange(false);
    expect(s.prefersReducedMotion).toBe(false);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0).toBeGreaterThan(0.3);
    expect(s.lastBossDeathFeedbackSecondary?.coreGlowAlpha ?? 0).toBeGreaterThan(0.3);
  });
});

// ===========================================================================
// 2. [R67 #3 · P1] drawBossDeathExplosions Strict Global 2-Pass + Batched Spark Rays
// ===========================================================================

describe('2. [R67 #3 · P1] drawBossDeathExplosions strict global 2-Pass, batched spark rays & zero orphan fillStyle', () => {
  it('emits ALL dark 0x0d1015 backings (blasts, spark rays, outer/inner shock rings, origin rings) across BOTH slots strictly BEFORE ALL Pass-2 bright foregrounds, and Pass-3 0xfef08a core glows strictly last (WebGL + Canvas2D)', () => {
    for (const enableFastTri of [true, false]) {
      for (const fi of [0, 1] as const) {
        const { s } = mountScene(enableFastTri, false);
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
        };
        s.accessibility = a11y;
        // Slot 0 advanced to 180ms so >= 2 blast stages & 2 shock rings coexist; Slot 1 fresh at 0ms
        s.bossDeathFx.triggerBossDeath(170, 310, 44, ROAD_BOUNDS, 67301, a11y);
        s.lastBossDeathFeedback = s.bossDeathFx.update(180, a11y);
        s.bossDeathFxSecondary.triggerBossDeath(370, 450, 48, ROAD_BOUNDS, 67302, a11y);
        s.lastBossDeathFeedbackSecondary = s.bossDeathFxSecondary.update(0, a11y);

        expect(s.bossDeathFx.getActiveExplosionsView().length).toBeGreaterThanOrEqual(2);
        expect(s.bossDeathFxSecondary.getActiveExplosionsView().length).toBeGreaterThanOrEqual(1);

        s.fxGfx.clear();
        s.drawBossDeathExplosions(s.fxGfx, fi > 0);
        expect(s.fxGfx.getTotalOrphanFillStyles(), `fastTri=${enableFastTri} fi=${fi}: 0 orphan fillStyle`).toBe(0);
        if (enableFastTri) {
          expect(s.fxGfx.strokePathCount).toBe(0);
          const darkIndices: number[] = [];
          const pass2BrightIndices: number[] = [];
          const pass3GlowIndices: number[] = [];
          const pass1SoftColors = new Set<number>([0x3b2f26]);
          for (const b of [
            ...s.bossDeathFx.getActiveExplosionsView(),
            ...s.bossDeathFxSecondary.getActiveExplosionsView(),
          ]) {
            pass1SoftColors.add(b.outerColor);
            if (fi > 0) pass1SoftColors.add(b.coreColor);
          }

          s.fxGfx.ops.forEach((op, idx) => {
            if (op.op !== 'tri') return;
            if (op.color === BOSS_RING_BACKING_COLOR) {
              darkIndices.push(idx);
            } else if (op.color === 0xfef08a) {
              pass3GlowIndices.push(idx);
            } else {
              // Exclude Pass 1A soft disks (outerColor @ <=0.43, charred 0x3b2f26, or coreColor flash disk <=0.62 BEFORE first dark op)
              const isSoftDisk =
                (darkIndices.length === 0 && pass1SoftColors.has(op.color)) ||
                op.color === 0x3b2f26;
              if (!isSoftDisk) {
                pass2BrightIndices.push(idx);
              }
            }
          });

          expect(darkIndices.length, `WebGL fi=${fi}: dark backing tris emitted`).toBeGreaterThan(50);
          expect(pass2BrightIndices.length, `WebGL fi=${fi}: bright Pass-2 tris emitted`).toBeGreaterThan(50);
          const lastDarkIdx = Math.max(...darkIndices);
          const firstBrightIdx = Math.min(...pass2BrightIndices);
          const lastBrightIdx = Math.max(...pass2BrightIndices);
          expect(
            lastDarkIdx,
            `WebGL fi=${fi}: ALL dark backings (last=${lastDarkIdx}) strictly precede ALL Pass-2 bright foregrounds (first=${firstBrightIdx})`,
          ).toBeLessThan(firstBrightIdx);

          if (fi > 0) {
            expect(pass3GlowIndices.length, 'WebGL fi=1: central 0xfef08a core glows emitted').toBeGreaterThan(0);
            expect(
              Math.min(...pass3GlowIndices),
              'WebGL fi=1: Pass-3 core glows strictly follow Pass-2 foregrounds',
            ).toBeGreaterThan(lastBrightIdx);
            expect(s.bossDeathCompositeFlashAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-6);
          }
        } else {
          // Canvas2D: ALL dark 0x0d1015 strokePath calls strictly precede ALL non-dark strokePath calls
          const strokeOps = s.fxGfx.ops
            .map((op, idx) => ({ op, idx }))
            .filter(({ op }) => op.op === 'strokePath');
          const darkStrokes = strokeOps.filter(({ op }) => op.color === BOSS_RING_BACKING_COLOR);
          const brightStrokes = strokeOps.filter(({ op }) => op.color !== BOSS_RING_BACKING_COLOR);
          expect(darkStrokes.length).toBeGreaterThan(4);
          expect(brightStrokes.length).toBeGreaterThan(4);
          expect(
            Math.max(...darkStrokes.map((x) => x.idx)),
            `Canvas2D fi=${fi}: ALL dark stroke backings precede ALL bright strokes`,
          ).toBeLessThan(Math.min(...brightStrokes.map((x) => x.idx)));
        }
      }
    }
  });

  it('batches 10 shrapnel spark rays into 1 dark fillStyle + 1 bright fillStyle per blast (not 10+10) and emits 0 orphan fillStyle when blasts/glows are clipped outside bossDeathClip', () => {
    const { s } = mountScene(true, false);
    const a11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.accessibility = a11y;
    s.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 67310, a11y);
    s.lastBossDeathFeedback = s.bossDeathFx.update(0, a11y);
    const blast0 = s.bossDeathFx.getActiveExplosionsView()[0]!;
    const sparkRays = Math.min(10, blast0.sparkCount);
    expect(sparkRays).toBeGreaterThanOrEqual(6);

    s.fxGfx.clear();
    s.drawBossDeathExplosions(s.fxGfx, true);
    expect(s.fxGfx.getTotalOrphanFillStyles()).toBe(0);

    // Count bright spark ray fillStyle calls (0xfde047 at fi=1) and dark backing calls at rayBackAlpha
    const rayFgStyleCalls = s.fxGfx.fillStyleCalls.filter(
      (c) => c.color === 0xfde047 && Math.abs(c.alpha - blast0.alpha * 0.92) < 1e-4,
    );
    expect(rayFgStyleCalls.length, '1 batched fillStyle for all bright spark rays per blast').toBe(1);
    const totalDarkStyleCalls = s.fxGfx.fillStyleCalls.filter((c) => c.color === BOSS_RING_BACKING_COLOR);
    // 1 core rim backing + 1 batched spark ray backing + 1 outer shock backing + 1 inner shock backing + 1 origin ring backing = 5 (NOT 14!)
    expect(totalDarkStyleCalls.length, 'total dark fillStyle calls batched (<= 5, not 14+)').toBeLessThanOrEqual(5);

    // Clipping test: blast completely above Top Boss Law Badge clip (minY=131) -> 0 orphan fillStyle on WebGL & Canvas2D
    for (const fastTri of [true, false]) {
      const { s: sClip } = mountScene(fastTri, false);
      sClip.bossLawBadgeVisible = true;
      sClip.bossBarBoundsApplied = true;
      sClip.bossDeathFx.triggerBossDeath(270, 10, 44, { left: 0, right: 540, top: 0, bottom: 200 }, 67311, a11y);
      sClip.lastBossDeathFeedback = sClip.bossDeathFx.update(0, a11y);
      sClip.fxGfx.clear();
      sClip.drawBossDeathExplosions(sClip.fxGfx, true);
      expect(sClip.fxGfx.getTotalOrphanFillStyles(), `fastTri=${fastTri} clipped blast: 0 orphan fillStyle`).toBe(0);
    }
  });
});

// ===========================================================================
// 3. [R67 #4A · P1] Ashencrown Astral Rings/Nodes 2-Pass + Orphan Guard & Veilcaster drawTetherAnchorHalo 2-Pass
// ===========================================================================

describe('3. [R67 #4A · P1] Ashencrown astral rings & orbiting law nodes 2-Pass + clipped orphan guard & Veilcaster tether halo diamond 2-Pass', () => {
  it('renders ALL Ashencrown astral dark backings (outer arcs + 3 orbiting law nodes + F2 mid arcs + F3 inner halo) strictly BEFORE ALL bright foregrounds on WebGL & Canvas2D', () => {
    for (const formIndex of [1, 2, 3] as const) {
      const { s } = mountScene(true, false);
      s.visualTimeMs = 1000;
      const boss = makeAshencrown(formIndex);
      const r = computeBossVisualRadius(boss.radius);
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true);
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.getTotalOrphanFillStyles(), `Ashencrown F${formIndex} unclipped: 0 orphan fillStyle`).toBe(0);

      // Isolate astral ops: ring/node triangles starting at first outer astral dark backing (dist >= r + 3.5)
      // up through the end of the astral block (before crown spires / pauldrons).
      const astralOps = s.worldGfx.ops
        .map((op, idx) => ({ op, idx }))
        .filter(({ op }) => op.op === 'tri' && triCenterDist(op, boss.x, boss.y) >= r + 3.5);
      // Crown spire tip triangles can exceed r + 3.5 above cy; exclude triangles whose color is plateFill or coreLightColor or spire gold rim after the astral block.
      // Instead, identify the exact astral colors: dark backing 0x0d1015, primaryLawColor, crownGold, goldFlare.
      const firstAstralDarkIdx = astralOps.find(({ op }) => op.color === BOSS_RING_BACKING_COLOR)!.idx;
      // Locate the last inner-halo / mid-arc / node bright triangle belonging to the astral ring section.
      // After section 1 (astral rings), section 2 starts with drawAshencrownSpire emitting plateFill triangles.
      const plateFill = formIndex === 1 ? 0x161c2c : formIndex === 2 ? 0x2a1419 : 0x380c12;
      const spireStartIdx = s.worldGfx.ops.findIndex(
        (op, idx) => idx > firstAstralDarkIdx && op.op === 'tri' && op.color === plateFill,
      );
      expect(spireStartIdx, `F${formIndex}: spire section follows astral section`).toBeGreaterThan(firstAstralDarkIdx);

      const sectionOps = s.worldGfx.ops
        .slice(firstAstralDarkIdx, spireStartIdx)
        .map((op, offset) => ({ op, idx: firstAstralDarkIdx + offset }));
      const darkBackings = sectionOps.filter(({ op }) => op.color === BOSS_RING_BACKING_COLOR);
      const brightForegrounds = sectionOps.filter(({ op }) => op.color !== BOSS_RING_BACKING_COLOR);

      expect(darkBackings.length, `F${formIndex}: all astral dark backing tris present`).toBeGreaterThanOrEqual(
        formIndex === 1 ? 72 : formIndex === 2 ? 136 : 160,
      );
      expect(brightForegrounds.length, `F${formIndex}: all astral bright foreground tris present`).toBeGreaterThanOrEqual(
        formIndex === 1 ? 72 : formIndex === 2 ? 136 : 160,
      );
      expect(
        Math.max(...darkBackings.map((x) => x.idx)),
        `Ashencrown F${formIndex}: ALL dark astral ring & orbiting node backings strictly precede ALL bright foregrounds`,
      ).toBeLessThan(Math.min(...brightForegrounds.map((x) => x.idx)));
    }
  });

  it('emits ZERO orphan fillStyle when Ashencrown astral nodes, spires, emitters & core disks are clipped by Top Boss HUD, Defense Line, or Highway Wall (WebGL & Canvas2D)', () => {
    for (const fastTri of [true, false]) {
      const { s } = mountScene(fastTri, false);
      s.visualTimeMs = 1000;
      s.bossLawBadgeVisible = true;
      s.bossBarBoundsApplied = true;
      const clippedPositions = [
        { label: 'top HUD clip', x: 270, y: 120 },
        { label: 'defense line clip', x: 270, y: DEFENSE_LINE_Y - 8 },
        { label: 'right wall clip', x: 482, y: 340 },
        { label: 'fully above HUD clip', x: 270, y: 40 },
      ];
      for (const pos of clippedPositions) {
        const boss = makeAshencrown(3, { x: pos.x, y: pos.y });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, pos.x, pos.y, 1, 'elite', true);
        expect(
          s.worldGfx.getTotalOrphanFillStyles(),
          `Ashencrown F3 fastTri=${fastTri} ${pos.label}: 0 orphan fillStyle`,
        ).toBe(0);
      }
    }
  });

  it('splits Veilcaster drawTetherAnchorHalo into strict 2-Pass (Pass 1: 0x0d1015@0.88 ring backing + 0x0b1220@0.92 diamond backing -> Pass 2: bright haloColor ring + inner diamond) with 0 orphan fillStyle when clipped', () => {
    for (const fi of [0, 1] as const) {
      const { s } = mountScene(true, false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
      const escort = makeTetherEscort(67401, 67400, 270, 360);

      s.worldGfx.clear();
      s.drawTetherAnchorHalo(s.worldGfx, escort, escort.x, escort.y, fi > 0);
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.getTotalOrphanFillStyles()).toBe(0);

      const expectedHaloColor = lerpColorMonotonic(0x5ea3cc, 0x7dd3fc, fi);
      const darkRingIdxs: number[] = [];
      const darkDiamondIdxs: number[] = [];
      const brightFgIdxs: number[] = [];

      s.worldGfx.ops.forEach((op, idx) => {
        if (op.op !== 'tri') return;
        if (op.color === BOSS_RING_BACKING_COLOR) darkRingIdxs.push(idx);
        else if (op.color === 0x0b1220) darkDiamondIdxs.push(idx);
        else if (op.color === expectedHaloColor) brightFgIdxs.push(idx);
      });

      expect(darkRingIdxs.length, `fi=${fi}: 32 halo ring dark backing tris`).toBe(32);
      expect(darkDiamondIdxs.length, `fi=${fi}: 2 diamond dark backing tris`).toBe(2);
      expect(brightFgIdxs.length, `fi=${fi}: 32 ring fg + 2 inner diamond fg = 34 tris`).toBe(34);
      expect(
        Math.max(...darkRingIdxs, ...darkDiamondIdxs),
        `fi=${fi}: BOTH dark halo ring & dark diamond backings strictly precede ALL bright haloColor foregrounds`,
      ).toBeLessThan(Math.min(...brightFgIdxs));
    }

    // Clipped diamond & halo emit 0 orphan fillStyle on WebGL & Canvas2D
    for (const fastTri of [true, false]) {
      const { s } = mountScene(fastTri, false);
      s.bossLawBadgeVisible = true;
      s.bossBarBoundsApplied = true;
      for (const y of [40, DEFENSE_LINE_Y - 5]) {
        const escort = makeTetherEscort(67402, 67400, 270, y);
        s.worldGfx.clear();
        s.drawTetherAnchorHalo(s.worldGfx, escort, escort.x, escort.y, true);
        expect(s.worldGfx.getTotalOrphanFillStyles(), `fastTri=${fastTri} y=${y}: 0 orphan fillStyle`).toBe(0);
      }
    }
  });
});

// ===========================================================================
// 4. [R67 #4B · P1] Eliminate 0% -> 1% Alpha & Color Cliffs on Ashencrown & Ironspine Hulls
// ===========================================================================

describe('4. [R67 #4B · P1] Smooth 0% -> 1% -> 100% continuity on Ashencrown & Ironspine hulls', () => {
  const TIERS = [0, 0.01, 0.05, 0.25, 0.5, 1.0] as const;

  it('removes all 2%-4% 0%->1% alpha cliffs on Ashencrown F1/F2/F3 (astral rings, nodes, mid arcs, inner halo, spire accent, emitter, solar core) while preserving exact fi=0 & fi=1 endpoints and <= 0.62 coreGlow ceiling', () => {
    for (const formIndex of [1, 2, 3] as const) {
      const samples: Array<{
        fi: number;
        ringAlpha: number;
        nodeAlpha: number;
        coreGlowAlpha: number;
        crownCoreAlpha: number;
        coreLightAlpha: number;
        midArcAlpha?: number;
        innerHaloAlpha?: number;
      }> = [];

      for (const fi of TIERS) {
        const { s } = mountScene(true, false);
        s.visualTimeMs = 1000;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        const boss = makeAshencrown(formIndex);
        const r = computeBossVisualRadius(boss.radius);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true);

        const outerRingR = r + 10;
        const primaryLawSteady = formIndex === 1 ? 0x5ea3cc : formIndex === 2 ? 0xd96b1f : 0xdc566a;
        const primaryLawFlash = formIndex === 1 ? 0x7dd3fc : formIndex === 2 ? 0xf97316 : 0xfb7185;
        const lerpSimple = (a: number, b: number, t: number) => {
          const rr = Math.round(((a >>> 16) & 255) * (1 - t) + ((b >>> 16) & 255) * t);
          const gg = Math.round(((a >>> 8) & 255) * (1 - t) + ((b >>> 8) & 255) * t);
          const bb = Math.round((a & 255) * (1 - t) + (b & 255) * t);
          return ((rr << 16) | (gg << 8) | bb) >>> 0;
        };
        const expectedLaw = lerpSimple(primaryLawSteady, primaryLawFlash, fi);
        const expectedGold = lerpSimple(0xd99a24, 0xfbbf24, fi);
        const expectedCoreLight =
          formIndex === 1
            ? lerpSimple(0x89c4e0, 0xbae6fd, fi)
            : formIndex === 2
              ? lerpSimple(0xdcb98a, 0xfed7aa, fi)
              : lerpSimple(0xe5d694, 0xfffbeb, fi);

        const ringOp = s.worldGfx.ops.find(
          (op) => op.op === 'tri' && op.color === expectedLaw && Math.abs(triCenterDist(op, boss.x, boss.y) - outerRingR) < 4,
        )!;
        const nodeOp = s.worldGfx.ops.find(
          (op) => op.op === 'tri' && op.color === expectedGold && Math.abs(triCenterDist(op, boss.x, boss.y) - outerRingR) < 4.5,
        )!;
        const coreGlowOp = s.worldGfx.ops.find(
          (op) => op.op === 'tri' && op.color === expectedLaw && op.alpha <= 0.63 && triCenterDist(op, boss.x, boss.y) < r * 0.45,
        )!;
        const crownCoreOp = s.worldGfx.ops.find(
          (op) => op.op === 'tri' && op.color === expectedGold && triCenterDist(op, boss.x, boss.y) < r * 0.3,
        )!;
        const coreLightOp = s.worldGfx.ops.find(
          (op) => op.op === 'tri' && op.color === expectedCoreLight && triCenterDist(op, boss.x, boss.y) < r * 0.2,
        )!;

        expect(ringOp, `F${formIndex} fi=${fi} outer ring`).toBeDefined();
        expect(nodeOp, `F${formIndex} fi=${fi} orbital node`).toBeDefined();
        expect(coreGlowOp, `F${formIndex} fi=${fi} core glow`).toBeDefined();
        expect(crownCoreOp, `F${formIndex} fi=${fi} crown gold core`).toBeDefined();
        expect(coreLightOp, `F${formIndex} fi=${fi} core light`).toBeDefined();
        expect(coreGlowOp.alpha, `F${formIndex} fi=${fi} coreGlow <= 0.62`).toBeLessThanOrEqual(0.620001);

        let midArcAlpha: number | undefined;
        if (formIndex >= 2) {
          const midOp = s.worldGfx.ops.find(
            (op) => op.op === 'tri' && op.color === expectedGold && Math.abs(triCenterDist(op, boss.x, boss.y) - (r + 16)) < 3,
          )!;
          expect(midOp, `F${formIndex} fi=${fi} mid arc`).toBeDefined();
          midArcAlpha = midOp.alpha;
        }
        let innerHaloAlpha: number | undefined;
        if (formIndex === 3) {
          const expectedFlare = lerpSimple(0xdcb93a, 0xfde047, fi);
          const innerOp = s.worldGfx.ops.find(
            (op) => op.op === 'tri' && op.color === expectedFlare && Math.abs(triCenterDist(op, boss.x, boss.y) - (r + 5.5)) < 3.5,
          )!;
          expect(innerOp, `F3 fi=${fi} inner halo`).toBeDefined();
          innerHaloAlpha = innerOp.alpha;
        }

        samples.push({
          fi,
          ringAlpha: ringOp.alpha,
          nodeAlpha: nodeOp.alpha,
          coreGlowAlpha: coreGlowOp.alpha,
          crownCoreAlpha: crownCoreOp.alpha,
          coreLightAlpha: coreLightOp.alpha,
          midArcAlpha,
          innerHaloAlpha,
        });
      }

      // Exact fi=0 & fi=1 endpoints
      expect(samples[0]!.ringAlpha).toBeCloseTo(0.82, 5);
      expect(samples[5]!.ringAlpha).toBeCloseTo(0.96, 5);
      expect(samples[0]!.nodeAlpha).toBeCloseTo(0.78, 5);
      expect(samples[5]!.nodeAlpha).toBeCloseTo(0.96, 5);
      expect(samples[0]!.coreGlowAlpha).toBeCloseTo(0.44, 5);
      expect(samples[0]!.crownCoreAlpha).toBeCloseTo(0.72, 5);
      expect(samples[5]!.crownCoreAlpha).toBeCloseTo(0.92, 5);
      expect(samples[0]!.coreLightAlpha).toBeCloseTo(0.84, 5);
      expect(samples[5]!.coreLightAlpha).toBeCloseTo(0.98, 5);

      // Zero 0% -> 1% cliff (every alpha delta across 0 -> 0.01 is <= 0.004!)
      expect(samples[1]!.ringAlpha - samples[0]!.ringAlpha, `F${formIndex} ringAlpha 0->1% smooth`).toBeLessThan(0.004);
      expect(samples[1]!.nodeAlpha - samples[0]!.nodeAlpha, `F${formIndex} nodeAlpha 0->1% smooth`).toBeLessThan(0.004);
      expect(samples[1]!.coreGlowAlpha - samples[0]!.coreGlowAlpha, `F${formIndex} coreGlowAlpha 0->1% smooth`).toBeLessThan(0.004);
      expect(samples[1]!.crownCoreAlpha - samples[0]!.crownCoreAlpha, `F${formIndex} crownCoreAlpha 0->1% smooth`).toBeLessThan(0.004);
      expect(samples[1]!.coreLightAlpha - samples[0]!.coreLightAlpha, `F${formIndex} coreLightAlpha 0->1% smooth`).toBeLessThan(0.004);
      if (formIndex >= 2) {
        expect(samples[0]!.midArcAlpha!).toBeCloseTo(0.72, 5);
        expect(samples[5]!.midArcAlpha!).toBeCloseTo(0.92, 5);
        expect(samples[1]!.midArcAlpha! - samples[0]!.midArcAlpha!).toBeLessThan(0.004);
      }
      if (formIndex === 3) {
        expect(samples[0]!.innerHaloAlpha!).toBeCloseTo(0.72, 5);
        expect(samples[5]!.innerHaloAlpha!).toBeCloseTo(0.94, 5);
        expect(samples[1]!.innerHaloAlpha! - samples[0]!.innerHaloAlpha!).toBeLessThan(0.004);
      }

      // Monotonic across all 6 tiers
      for (let i = 1; i < samples.length; i += 1) {
        expect(samples[i]!.ringAlpha).toBeGreaterThanOrEqual(samples[i - 1]!.ringAlpha - 1e-6);
        expect(samples[i]!.nodeAlpha).toBeGreaterThanOrEqual(samples[i - 1]!.nodeAlpha - 1e-6);
        expect(samples[i]!.coreGlowAlpha).toBeGreaterThanOrEqual(samples[i - 1]!.coreGlowAlpha - 1e-6);
        expect(samples[i]!.crownCoreAlpha).toBeGreaterThanOrEqual(samples[i - 1]!.crownCoreAlpha - 1e-6);
        expect(samples[i]!.coreLightAlpha).toBeGreaterThanOrEqual(samples[i - 1]!.coreLightAlpha - 1e-6);
      }
    }
  });

  it('removes 0%->1% color step cliffs on Ironspine F1 crownStroke, F2/F3 inner core, and F1/F2/F3 eyes via lerpColorMonotonic while keeping fi=0 & fi=1 bit-identical', () => {
    for (const formIndex of [1, 2, 3] as const) {
      const eyeLums: number[] = [];
      const coreLums: number[] = [];
      const crownLums: number[] = [];

      for (const fi of TIERS) {
        const { s } = mountScene(true, false);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        const boss = makeIronspine(formIndex);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true);
        expect(s.worldGfx.strokePathCount).toBe(0);

        const isF1 = formIndex === 1;
        const expectedEyeColor = lerpColorMonotonic(
          isF1 ? 0x5ea3cc : 0xd99226,
          isF1 ? 0x7dd3fc : 0xfde047,
          fi,
        );
        const eyeTris = s.worldGfx.ops.filter(
          (o) => o.op === 'tri' && o.color === expectedEyeColor && o.alpha === 1 && (o.y ?? 0) > boss.y,
        );
        expect(eyeTris.length, `Ironspine F${formIndex} fi=${fi}: smooth eyeColor 0x${expectedEyeColor.toString(16)}`).toBe(8);
        eyeLums.push(relativeLuminance(blendOverBg(expectedEyeColor, 1, ASPHALT_HEX)));

        if (isF1) {
          const expectedCrown = lerpColorMonotonic(0x5ea3cc, 0x7dd3fc, fi);
          const crownTris = s.worldGfx.ops.filter(
            (o) => o.op === 'tri' && o.color === expectedCrown && Math.abs(o.alpha - 0.85) < 1e-4,
          );
          expect(crownTris.length, `Ironspine F1 fi=${fi}: smooth crownStroke 0x${expectedCrown.toString(16)}`).toBe(18);
          crownLums.push(relativeLuminance(blendOverBg(expectedCrown, 0.85, ASPHALT_HEX)));
        } else {
          const expectedCore = lerpColorMonotonic(0xd99226, 0xfef08a, fi);
          const coreTris = s.worldGfx.ops.filter(
            (o) => o.op === 'tri' && o.color === expectedCore && Math.abs(o.alpha - 0.95) < 1e-4,
          );
          expect(coreTris.length, `Ironspine F${formIndex} fi=${fi}: smooth inner core 0x${expectedCore.toString(16)}`).toBe(6);
          coreLums.push(relativeLuminance(blendOverBg(expectedCore, 0.95, ASPHALT_HEX)));
        }
      }

      // Smooth 0% -> 1% transition (tiny luminance step, no step jump to 100%) + monotonic across all tiers
      expect(eyeLums[1]! - eyeLums[0]!, `Ironspine F${formIndex} eye 0->1% smooth`).toBeLessThan(0.015);
      for (let i = 1; i < eyeLums.length; i += 1) {
        expect(eyeLums[i]!).toBeGreaterThanOrEqual(eyeLums[i - 1]! - 1e-6);
      }
      if (formIndex === 1) {
        expect(crownLums[1]! - crownLums[0]!, 'Ironspine F1 crown 0->1% smooth').toBeLessThan(0.015);
        for (let i = 1; i < crownLums.length; i += 1) {
          expect(crownLums[i]!).toBeGreaterThanOrEqual(crownLums[i - 1]! - 1e-6);
        }
      } else {
        expect(coreLums[1]! - coreLums[0]!, `Ironspine F${formIndex} core 0->1% smooth`).toBeLessThan(0.015);
        for (let i = 1; i < coreLums.length; i += 1) {
          expect(coreLums[i]!).toBeGreaterThanOrEqual(coreLums[i - 1]! - 1e-6);
        }
      }
    }
  });
});
