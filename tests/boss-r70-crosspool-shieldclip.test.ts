import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (WebGL fillTriangle + Canvas2D fillPath parity)
// ---------------------------------------------------------------------------

interface DrawOp {
  op: 'rect' | 'tri' | 'poly' | 'strokeRect' | 'strokePath';
  color: number;
  alpha: number;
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
    public lastFillColor = 0;
    public lastFillAlpha = 1;
    public lastLineColor = 0;
    public lastLineAlpha = 1;
    public lastLineWidth = 1;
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
        this.fillTriangle = () => {
          this.pendingFillStyle = false;
          this.ops.push({
            op: 'tri',
            color: this.lastFillColor,
            alpha: this.lastFillAlpha,
          });
          return this;
        };
      }
    }

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops = [];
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
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.lastLineWidth = width;
      this.lastLineColor = color;
      this.lastLineAlpha = alpha;
      return this;
    }
    public fillRect(): this {
      this.pendingFillStyle = false;
      this.ops.push({
        op: 'rect',
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
      });
      return this;
    }
    public strokeRect(): this {
      this.ops.push({
        op: 'strokeRect',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
      });
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.ops.push({
        op: 'strokePath',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
      });
      return this;
    }
    public fillPath(): this {
      this.pendingFillStyle = false;
      this.ops.push({
        op: 'poly',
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
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
      },
    };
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
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import {
  AshtideScene,
  BOSS_HIGH_CONTRAST_BACKING_ALPHA,
  BOSS_RING_BACKING_COLOR,
  arcSurvivesClipBounds,
} from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Scene Internals & Factories
// ---------------------------------------------------------------------------

type CrossPoolOrigin =
  | 'shatter'
  | 'collapse'
  | 'horde'
  | 'boss'
  | 'boss_flank'
  | 'boss_backwash'
  | 'boss_law'
  | 'aegis';

interface SceneR70Internals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossFlankCueBrightCooldownMs: number;
  bossFlankCueBrightBurstTick: number;
  bossFlankCueBrightBurstState: boolean;
  coolantBackwashSweepBrightCooldownMs: number;
  coolantBackwashSweepBright: boolean;
  bossLawSweepBrightCooldownMs: number;
  bossLawSweepBright: boolean;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  bossExternalAegisImpactLockMs: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  sceneBrightOpenedThisFrame: boolean;
  ashlingShatterPool: { reset: () => void; getBrightCooldownRemainingMs: () => number };
  ashlingAuraCollapsePool: { reset: () => void; getBrightCooldownRemainingMs: () => number };
  hordeSpecialFx: { reset: () => void; hasActiveBrightCooldown: () => boolean };
  notifyCrossPoolBrightBurstOpened: (
    origin: CrossPoolOrigin,
    deferHordeBrightNotify?: boolean,
    isDelayedSpitImpact?: boolean,
  ) => void;
  acquireBossFlankCueBright: (tick: number) => boolean;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (
    dtMs: number,
    effDtMs: number,
    hitstopMs: number,
    wallSafeDtMs: number,
    poolStrobeDecayMs?: number,
  ) => void;
  drawAsher: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(): SceneR70Internals {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneR70Internals;
  s.sim.phase = 'combat';
  s.sim.tide = 20;
  s.sim.tick = 1400;
  s.sim.ashers = [];
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 28;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    reducedMotion: false,
  };
  return s;
}

function resetCrossPoolState(s: SceneR70Internals): void {
  s.ashlingShatterPool.reset();
  s.ashlingAuraCollapsePool.reset();
  s.hordeSpecialFx.reset();
  s.bossFlankCueBrightCooldownMs = 0;
  s.bossFlankCueBrightBurstTick = -1;
  s.bossFlankCueBrightBurstState = false;
  s.coolantBackwashSweepBrightCooldownMs = 0;
  s.coolantBackwashSweepBright = false;
  s.bossLawSweepBrightCooldownMs = 0;
  s.bossLawSweepBright = false;
  s.aegisDeflectedBoltBrightCooldownMs = 0;
  s.externalAegisDeflectedBoltBrightLockMs = 0;
  s.bossExternalAegisImpactLockMs = 0;
  s.hitImpactRingBrightCooldownMs = 340;
  s.sparkBrightCooldownMs = 340;
  s.sceneBrightOpenedThisFrame = false;
}

function fireHeatFlareBackwash(s: SceneR70Internals, tick: number): void {
  s.consumeSimEvents([
    {
      type: 'boss_ability',
      tick,
      targetId: 70101,
      kind: 'tidebringer-ironspine',
      abilityKind: 'heat_flare',
      phase: 'trigger',
      x: TURRET_X,
      y: 260,
      value: 0,
      counterplayBreak: true,
    } as SimEvent,
  ]);
}

function fireRuleOverrideLaw(s: SceneR70Internals, tick: number, lawIdx = 2): void {
  s.consumeSimEvents([
    {
      type: 'boss_ability',
      tick,
      targetId: 70102,
      kind: 'tidebringer-ashencrown',
      abilityKind: 'rule_override',
      phase: 'trigger',
      x: TURRET_X,
      y: 260,
      value: lawIdx,
    } as SimEvent,
  ]);
}

function makeShieldedBoss(overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
  const phase = def.phases[0]!;
  return {
    id: 70201,
    kind: 'tidebringer-ashencrown',
    name: def.name,
    archetype: 'warden',
    x: TURRET_X,
    y: 400,
    vx: 0,
    vy: 0,
    radius: def.bodyRadius,
    hp: 6000,
    maxHp: def.baseHp,
    shield: 720,
    maxShield: 720,
    shieldDamageReduction: phase.shieldDamageReduction,
    armor: 0,
    hardness: phase.armorHardness,
    baseHardness: phase.armorHardness,
    speed: phase.speed,
    contactDamage: def.contactDamage,
    reward: 0,
    isBoss: true,
    tidebringerId: 'tidebringer-ashencrown',
    formIndex: 1,
    kbResist: phase.knockbackResist,
    entranceComplete: true,
    hitFlashMs: 0,
    phaseTransitionTicks: 0,
    telegraphKind: null,
    telegraphTicksLeft: 0,
    telegraphTotalTicks: 0,
    telegraphDamageTaken: 0,
    telegraphShieldDamageTaken: 0,
    surgeTicksLeft: 0,
    pressureCooldownTicks: 240,
    ...overrides,
  };
}

function buildShieldUnit10(): Float32Array {
  const segs = 10;
  const start = 0.2 * Math.PI;
  const end = 0.8 * Math.PI;
  const out = new Float32Array((segs + 1) * 2);
  for (let i = 0; i <= segs; i += 1) {
    const a = start + ((end - start) * i) / segs;
    out[i * 2] = Math.cos(a);
    out[i * 2 + 1] = Math.sin(a);
  }
  return out;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    (scene as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. Boss 3-Channel Cross-Pool Anti-Strobe Interlock
// ---------------------------------------------------------------------------

describe('Commit #89R70 — Part 1: Boss 3-Channel Cross-Pool Anti-Strobe Interlock', () => {
  it('1A. boss_flank locks coolantBackwashSweep & bossLawSweep >= 340ms (blocking <340ms brights), preserves >340ms & heals non-finite, keeps paired same-tick flank cue, and preserves 35BU Aegis contract', () => {
    const s = mountScene();
    resetCrossPoolState(s);

    expect(s.acquireBossFlankCueBright(7001), 'boss_flank opens bright').toBe(true);
    expect(s.bossFlankCueBrightCooldownMs).toBe(340);
    expect(
      s.coolantBackwashSweepBrightCooldownMs,
      'boss_flank raises coolantBackwashSweepBrightCooldownMs >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.bossLawSweepBrightCooldownMs,
      'boss_flank raises bossLawSweepBrightCooldownMs >= 340',
    ).toBeGreaterThanOrEqual(340);

    // 35BU Aegis contract + cross-pool Ashling/Horde notifications preserved
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.bossExternalAegisImpactLockMs).toBeGreaterThanOrEqual(340);
    expect(
      s.externalAegisDeflectedBoltBrightLockMs,
      'boss_flank must NEVER touch externalAegisDeflectedBoltBrightLockMs',
    ).toBe(0);
    expect(s.ashlingShatterPool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);
    expect(s.sceneBrightOpenedThisFrame).toBe(true);

    // Same-tick paired flank cue remains bright
    expect(s.acquireBossFlankCueBright(7001), 'paired same-tick flank cue stays bright').toBe(true);

    // Subsequent heat_flare backwash & rule_override law within <340ms stay non-bright
    s.updateVisualEffects(100, 100, 0, 100, 100);
    fireHeatFlareBackwash(s, 7007);
    expect(
      s.coolantBackwashSweepBright,
      'heat_flare backwash @ t+100ms after boss_flank stays non-bright',
    ).toBe(false);
    fireRuleOverrideLaw(s, 7008, 1);
    expect(
      s.bossLawSweepBright,
      'rule_override law @ t+100ms after boss_flank stays non-bright',
    ).toBe(false);

    // Preserves >340ms values on sibling Boss channels
    resetCrossPoolState(s);
    s.coolantBackwashSweepBrightCooldownMs = 460;
    s.bossLawSweepBrightCooldownMs = 480;
    expect(s.acquireBossFlankCueBright(7020)).toBe(true);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(460);
    expect(s.bossLawSweepBrightCooldownMs).toBe(480);

    // Self-heals non-finite sibling cooldowns to 340ms
    resetCrossPoolState(s);
    s.coolantBackwashSweepBrightCooldownMs = Number.NaN;
    s.bossLawSweepBrightCooldownMs = Number.NEGATIVE_INFINITY;
    expect(s.acquireBossFlankCueBright(7030)).toBe(true);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(340);
    expect(s.bossLawSweepBrightCooldownMs).toBe(340);
  });

  it('1B. boss_backwash (heat_flare counterplayBreak) locks bossFlankCue & bossLawSweep >= 340ms, preserves 35BU Aegis contract, and drains cleanly after 340ms', () => {
    const s = mountScene();
    resetCrossPoolState(s);

    fireHeatFlareBackwash(s, 7101);
    expect(s.coolantBackwashSweepBright, 'heat_flare backwash opens bright').toBe(true);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(340);
    expect(
      s.bossFlankCueBrightCooldownMs,
      'boss_backwash raises bossFlankCueBrightCooldownMs >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.bossLawSweepBrightCooldownMs,
      'boss_backwash raises bossLawSweepBrightCooldownMs >= 340',
    ).toBeGreaterThanOrEqual(340);

    // 35BU contract preserved
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.bossExternalAegisImpactLockMs).toBeGreaterThanOrEqual(340);
    expect(
      s.externalAegisDeflectedBoltBrightLockMs,
      'boss_backwash must NEVER touch externalAegisDeflectedBoltBrightLockMs',
    ).toBe(0);

    // <340ms follow-up flank & law stay non-bright
    s.updateVisualEffects(120, 120, 0, 120, 120);
    expect(
      s.acquireBossFlankCueBright(7108),
      'boss_flank @ t+120ms after boss_backwash stays non-bright',
    ).toBe(false);
    fireRuleOverrideLaw(s, 7109, 2);
    expect(
      s.bossLawSweepBright,
      'boss_law @ t+120ms after boss_backwash stays non-bright',
    ).toBe(false);

    // Remaining 220ms drain -> unlocks cleanly
    s.updateVisualEffects(220, 220, 0, 220, 220);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);
    fireRuleOverrideLaw(s, 7125, 3);
    expect(s.bossLawSweepBright, 'boss_law opens bright after 340ms drain').toBe(true);
  });

  it('1C. boss_law (rule_override) locks bossFlankCue & coolantBackwashSweep >= 340ms, preserves 35BU Aegis contract, and caps alternating 3-channel bursts <= 3 / 1000ms', () => {
    const s = mountScene();
    resetCrossPoolState(s);

    fireRuleOverrideLaw(s, 7201, 2);
    expect(s.bossLawSweepBright, 'rule_override law opens bright').toBe(true);
    expect(s.bossLawSweepBrightCooldownMs).toBe(340);
    expect(
      s.bossFlankCueBrightCooldownMs,
      'boss_law raises bossFlankCueBrightCooldownMs >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.coolantBackwashSweepBrightCooldownMs,
      'boss_law raises coolantBackwashSweepBrightCooldownMs >= 340',
    ).toBeGreaterThanOrEqual(340);

    // 35BU contract preserved
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.bossExternalAegisImpactLockMs).toBeGreaterThanOrEqual(340);
    expect(
      s.externalAegisDeflectedBoltBrightLockMs,
      'boss_law must NEVER touch externalAegisDeflectedBoltBrightLockMs',
    ).toBe(0);

    // <340ms follow-up flank & backwash stay non-bright
    s.updateVisualEffects(150, 150, 0, 150, 150);
    expect(
      s.acquireBossFlankCueBright(7210),
      'boss_flank @ t+150ms after boss_law stays non-bright',
    ).toBe(false);
    fireHeatFlareBackwash(s, 7211);
    expect(
      s.coolantBackwashSweepBright,
      'boss_backwash @ t+150ms after boss_law stays non-bright',
    ).toBe(false);

    // Rolling 1000ms WCAG 2.3.1 anti-strobe check across alternating Boss channels every 170ms
    resetCrossPoolState(s);
    const brightTimestampsMs: number[] = [];
    for (let step = 0; step < 12; step += 1) {
      const nowMs = step * 170;
      const tick = 7300 + step * 10;
      const channel = step % 3;
      let opened = false;
      if (channel === 0) {
        opened = s.acquireBossFlankCueBright(tick);
      } else if (channel === 1) {
        fireHeatFlareBackwash(s, tick);
        opened = s.coolantBackwashSweepBright;
      } else {
        fireRuleOverrideLaw(s, tick, (step % 3) + 1);
        opened = s.bossLawSweepBright;
      }
      if (opened) brightTimestampsMs.push(nowMs);
      s.updateVisualEffects(170, 170, 0, 170, 170);
    }
    expect(brightTimestampsMs.length).toBeGreaterThan(0);
    for (const t0 of brightTimestampsMs) {
      const countIn1000ms = brightTimestampsMs.filter((t) => t >= t0 && t < t0 + 1000).length;
      expect(
        countIn1000ms,
        `combined Boss bright bursts in [${t0}, ${t0 + 1000}) must be <= 3`,
      ).toBeLessThanOrEqual(3);
    }
  });

  it('1D. preserves legacy "boss" origin backward compatibility and non-Boss origins locking all 3 Boss channels', () => {
    const s = mountScene();
    resetCrossPoolState(s);

    // Legacy 'boss' origin keeps all 3 Boss cooldowns untouched while honoring 35BU & external pools
    s.notifyCrossPoolBrightBurstOpened('boss');
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(0);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.bossExternalAegisImpactLockMs).toBeGreaterThanOrEqual(340);
    expect(s.externalAegisDeflectedBoltBrightLockMs).toBe(0);
    expect(s.ashlingShatterPool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);

    // All non-Boss origins still lock ALL 3 Boss channels >= 340ms
    for (const origin of ['shatter', 'collapse', 'horde', 'aegis'] as const) {
      resetCrossPoolState(s);
      s.notifyCrossPoolBrightBurstOpened(origin);
      expect(
        s.bossFlankCueBrightCooldownMs,
        `${origin} locks bossFlankCue >= 340`,
      ).toBeGreaterThanOrEqual(340);
      expect(
        s.coolantBackwashSweepBrightCooldownMs,
        `${origin} locks coolantBackwashSweep >= 340`,
      ).toBeGreaterThanOrEqual(340);
      expect(
        s.bossLawSweepBrightCooldownMs,
        `${origin} locks bossLawSweep >= 340`,
      ).toBeGreaterThanOrEqual(340);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. isWarden Front 3-Segment Shield Arc Clip Gate
// ---------------------------------------------------------------------------

describe('Commit #89R70 — Part 2: isWarden Front 3-Segment Shield Arc Clip Gate', () => {
  const shieldUnit10 = buildShieldUnit10();
  const SIN_END = Math.sin(0.2 * Math.PI);
  const COS_END = Math.cos(0.2 * Math.PI);

  /**
   * Computes exact shield-arc geometry ops emitted by `drawAsher` for an `isWarden` Boss by
   * diffing shielded (`shield=720`) vs unshielded (`shield=0`) arc ops (`tri` in WebGL, `poly` in Canvas2D).
   */
  function measureWardenShieldArcDelta(
    s: SceneR70Internals,
    cx: number,
    cy: number,
    enableFastTri: boolean,
  ): {
    totalDelta: number;
    mistDelta: number;
    backingDelta: number;
    rimDelta: number;
    orphanFillStyleCount: number;
  } {
    const opKind: DrawOp['op'] = enableFastTri ? 'tri' : 'poly';
    const gShield = new MockGraphics(enableFastTri);
    const gBare = new MockGraphics(enableFastTri);
    const bossShield = makeShieldedBoss({ x: cx, y: cy, shield: 720, maxShield: 720 });
    const bossBare = makeShieldedBoss({ x: cx, y: cy, shield: 0, maxShield: 720 });

    s.drawAsher(gShield, bossShield, cx, cy, 1, 'full', true);
    s.drawAsher(gBare, bossBare, cx, cy, 1, 'full', true);

    const countBy = (ops: readonly DrawOp[], pred: (o: DrawOp) => boolean): number =>
      ops.filter((o) => o.op === opKind && pred(o)).length;

    const totalDelta = countBy(gShield.ops, () => true) - countBy(gBare.ops, () => true);
    const mistDelta =
      countBy(gShield.ops, (o) => o.color === 0x38bdf8 && o.alpha < 0.5) -
      countBy(gBare.ops, (o) => o.color === 0x38bdf8 && o.alpha < 0.5);
    const backingDelta =
      countBy(
        gShield.ops,
        (o) =>
          o.color === BOSS_RING_BACKING_COLOR &&
          Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-6,
      ) -
      countBy(
        gBare.ops,
        (o) =>
          o.color === BOSS_RING_BACKING_COLOR &&
          Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-6,
      );
    const rimDelta =
      countBy(gShield.ops, (o) => (o.color === 0x7dd3fc || o.color === 0x5ea3cc) && o.alpha >= 0.9) -
      countBy(gBare.ops, (o) => (o.color === 0x7dd3fc || o.color === 0x5ea3cc) && o.alpha >= 0.9);

    return {
      totalDelta,
      mistDelta,
      backingDelta,
      rimDelta,
      orphanFillStyleCount: gShield.orphanFillStyleCount,
    };
  }

  it('2A. emits ZERO orphan mist/backing/rim slivers at top HUD (TOP_ENGAGE_Y / bossBar / lawBadge), bottom defense line, and left/right road shoulders when 2.4px rim is clipped out (WebGL & Canvas2D)', () => {
    const s = mountScene();
    const baseBoss = makeShieldedBoss();
    const r = computeBossVisualRadius(baseBoss.radius);
    const shieldRadius = r + 7;
    const shieldCyOffset = r * 0.08;

    const sliverEdges: Array<{
      label: string;
      bossBar: boolean;
      lawBadge: boolean;
      minY: number;
      cx: number;
      cy: number;
    }> = [
      {
        label: 'top HUD (TOP_ENGAGE_Y=74)',
        bossBar: false,
        lawBadge: false,
        minY: TOP_ENGAGE_Y,
        cx: TURRET_X,
        cy: TOP_ENGAGE_Y - (shieldRadius + 1.5) - shieldCyOffset,
      },
      {
        label: 'top HUD (bossBar minY=110)',
        bossBar: true,
        lawBadge: false,
        minY: 110,
        cx: TURRET_X,
        cy: 110 - (shieldRadius + 1.5) - shieldCyOffset,
      },
      {
        label: 'top HUD (bossLawBadge minY=131)',
        bossBar: true,
        lawBadge: true,
        minY: 131,
        cx: TURRET_X,
        cy: 131 - (shieldRadius + 1.5) - shieldCyOffset,
      },
      {
        label: 'bottom defense line (DEFENSE_LINE_Y=820)',
        bossBar: false,
        lawBadge: false,
        minY: TOP_ENGAGE_Y,
        cx: TURRET_X,
        cy: DEFENSE_LINE_Y - (shieldRadius - 1.75) * SIN_END - shieldCyOffset,
      },
      {
        label: 'left road shoulder (ROAD_LEFT=50)',
        bossBar: false,
        lawBadge: false,
        minY: TOP_ENGAGE_Y,
        cx: ROAD_LEFT - (shieldRadius + 1.75) * COS_END,
        cy: 400,
      },
      {
        label: 'right road shoulder (ROAD_RIGHT=490)',
        bossBar: false,
        lawBadge: false,
        minY: TOP_ENGAGE_Y,
        cx: ROAD_RIGHT + (shieldRadius + 1.75) * COS_END,
        cy: 400,
      },
    ];

    for (const edge of sliverEdges) {
      s.bossBarBoundsApplied = edge.bossBar;
      s.bossLawBadgeVisible = edge.lawBadge;
      const clip = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: edge.minY, maxY: DEFENSE_LINE_Y };
      const shieldCy = edge.cy + shieldCyOffset;

      // Confirm fixture places 2.4px rim strictly outside clip while wider 4.6px backing & 5.2px mist straddle it
      expect(
        arcSurvivesClipBounds(edge.cx, shieldCy, shieldRadius, shieldUnit10, 2.4, clip),
        `${edge.label}: 2.4px rim must be clipped out`,
      ).toBe(false);
      expect(
        arcSurvivesClipBounds(edge.cx, shieldCy, shieldRadius, shieldUnit10, 4.6, clip),
        `${edge.label}: 4.6px backing straddles clip edge without gate`,
      ).toBe(true);
      expect(
        arcSurvivesClipBounds(edge.cx, shieldCy, shieldRadius + 0.5, shieldUnit10, 5.2, clip),
        `${edge.label}: 5.2px mist straddles clip edge without gate`,
      ).toBe(true);

      for (const enableFastTri of [true, false]) {
        const mode = enableFastTri ? 'WebGL' : 'Canvas2D';
        const delta = measureWardenShieldArcDelta(s, edge.cx, edge.cy, enableFastTri);
        expect(
          delta.mistDelta,
          `${edge.label} [${mode}]: 0 orphan 5.2px mist slivers`,
        ).toBe(0);
        expect(
          delta.backingDelta,
          `${edge.label} [${mode}]: 0 orphan 4.6px dark backing slivers`,
        ).toBe(0);
        expect(
          delta.rimDelta,
          `${edge.label} [${mode}]: 0 rim ops`,
        ).toBe(0);
        expect(
          delta.totalDelta,
          `${edge.label} [${mode}]: 0 total shield arc ops when 2.4px rim clipped out`,
        ).toBe(0);
        expect(
          delta.orphanFillStyleCount,
          `${edge.label} [${mode}]: 0 orphan fillStyle`,
        ).toBe(0);
      }
    }
  });

  it('2B. still draws all 3 shield arcs (5.2px mist, 4.6px dark backing, 2.4px rim) normally when 2.4px rim survives clip (center road & barely-visible top edge, WebGL & Canvas2D)', () => {
    const s = mountScene();
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;
    const baseBoss = makeShieldedBoss();
    const r = computeBossVisualRadius(baseBoss.radius);
    const shieldRadius = r + 7;
    const shieldCyOffset = r * 0.08;

    // 1. Center road (unclipped): exact 10 segments * 2 tris/seg = 20 tris per arc in WebGL, 10 polys per arc in Canvas2D
    for (const enableFastTri of [true, false]) {
      const expectedPerArc = enableFastTri ? 20 : 10;
      const mode = enableFastTri ? 'WebGL' : 'Canvas2D';
      const delta = measureWardenShieldArcDelta(s, TURRET_X, 400, enableFastTri);
      expect(delta.mistDelta, `center [${mode}]: mist arc`).toBe(expectedPerArc);
      expect(delta.backingDelta, `center [${mode}]: dark backing arc`).toBe(expectedPerArc);
      expect(delta.rimDelta, `center [${mode}]: rim arc`).toBe(expectedPerArc);
      expect(delta.totalDelta, `center [${mode}]: all 3 arcs`).toBe(expectedPerArc * 3);
      expect(delta.orphanFillStyleCount, `center [${mode}]: 0 orphan fillStyle`).toBe(0);
    }

    // 2. Barely-visible top HUD edge (2.4px rim survives by ~0.6px): all 3 arcs draw
    const barelyVisibleCy = TOP_ENGAGE_Y - (shieldRadius + 0.6) - shieldCyOffset;
    const clip = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
    expect(
      arcSurvivesClipBounds(TURRET_X, barelyVisibleCy + shieldCyOffset, shieldRadius, shieldUnit10, 2.4, clip),
    ).toBe(true);
    for (const enableFastTri of [true, false]) {
      const mode = enableFastTri ? 'WebGL' : 'Canvas2D';
      const delta = measureWardenShieldArcDelta(s, TURRET_X, barelyVisibleCy, enableFastTri);
      expect(delta.mistDelta, `barely-visible top [${mode}]: mist draws`).toBeGreaterThan(0);
      expect(delta.backingDelta, `barely-visible top [${mode}]: dark backing draws`).toBeGreaterThan(0);
      expect(delta.rimDelta, `barely-visible top [${mode}]: rim draws`).toBeGreaterThan(0);
      expect(delta.orphanFillStyleCount, `barely-visible top [${mode}]: 0 orphan fillStyle`).toBe(0);
    }
  });
});
