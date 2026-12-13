import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type DamageNumberPool,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (matches boss-r64-scene-2pass-hooks.test.ts)
// ---------------------------------------------------------------------------

interface DrawOp {
  op: 'rect' | 'tri' | 'strokeRect' | 'strokePath';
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

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops = [];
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
  BOSS_RING_BACKING_COLOR,
} from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Scene Internals & Factories
// ---------------------------------------------------------------------------

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  bright: boolean;
  renderColorHint?: number;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: number;
  kind: string;
  bright: boolean;
}

interface RecoilTrailSlot {
  active: boolean;
  bossId: number;
  x: number;
  fromY: number;
  toY: number;
  radius: number;
  accentHex: number;
  elapsedMs: number;
  durationMs: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  worldGfx: InstanceType<typeof MockGraphics>;
  damageNumberPool: DamageNumberPool;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  bossInterruptRecoilTrails: RecoilTrailSlot[];
  sweepCalloutLabel: {
    text: string;
    color: string;
    visible: boolean;
    x: number;
    y: number;
    setVisible: (v: boolean) => void;
    setText: (t: string) => void;
  };
  sweepCalloutTimerMs: number;
  sweepCalloutIsBossPriority: boolean;
  sweepCalloutBossKind: 'interrupt' | 'tether' | 'vent' | null;
  coolantBackwashSweepBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  visualTimeMs: number;
  soundEngine: {
    playShieldBlockClang: () => boolean;
    playBossHeatFlareDeflect: () => boolean;
    consumeSimEvents: (events: readonly SimEvent[]) => void;
  };
  capturePreStepAsherSnapshots: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  considerCustomShake: (magnitude: number, angle: number, durationMs: number) => void;
  resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
  spawnBossInterruptRecoilTrail: (
    bossId: number,
    x: number,
    fromY: number,
    toY: number,
    radius: number,
    accentHex: number,
    durationMs?: number,
  ) => void;
  drawBossInterruptRecoilTrails: (
    g: InstanceType<typeof MockGraphics>,
    flashVisible: boolean,
    flashIntensity: number,
    assumeBossBar?: boolean,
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
}

const activeScenes: AshtideScene[] = [];

function mountScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.sim.tide = 20;
  s.sim.tick = 1200;
  s.sim.ashers = [];
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 36;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    reducedMotion: false,
  };
  s.coolantBackwashSweepBrightCooldownMs = 0;
  s.hitImpactRingBrightCooldownMs = 0;
  return { scene, s };
}

function clearFx(s: SceneInternals): void {
  for (const r of s.impactRings) r.active = false;
  for (const p of s.particles) p.active = false;
  for (const t of s.bossInterruptRecoilTrails) t.active = false;
  s.damageNumberPool.clear();
  s.sweepCalloutLabel.setVisible(false);
  s.sweepCalloutLabel.setText('');
  s.sweepCalloutTimerMs = 0;
  s.sweepCalloutIsBossPriority = false;
  s.sweepCalloutBossKind = null;
  s.coolantBackwashSweepBrightCooldownMs = 0;
  s.hitImpactRingBrightCooldownMs = 0;
}

function makeAshencrown(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 66001,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'warden',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    speed: 38,
    radius: 48,
    hp: 7200,
    maxHp: 7200,
    shield: 288,
    maxShield: 288,
    armor: 14,
    hardness: 0.32,
    contactDamage: 40,
    reward: 220,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ashencrown',
    escortAuraRadius: 0,
    phaseTransitionTicks: 0,
    ...overrides,
  };
}

function makeIronspine(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 66010,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 0,
    speed: 30,
    radius: 44,
    hp: 1200,
    maxHp: 1800,
    shield: 120,
    maxShield: 120,
    armor: 10,
    hardness: 0.35,
    contactDamage: 28,
    reward: 90,
    isBoss: true,
    entranceComplete: true,
    formIndex: 2,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 0,
    phaseTransitionTicks: 0,
    ...overrides,
  };
}

function makeSummonedEscort(
  id: number,
  summonerBossId: number,
  kind: 'ash-warder' | 'fissure-husk' | 'flare-skitter',
  x = TURRET_X - 80,
  y = 430,
): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype: kind === 'ash-warder' ? 'armored' : kind === 'fissure-husk' ? 'splitter' : 'crawler',
    x,
    y,
    vx: 0,
    vy: 28,
    speed: 28,
    radius: 17,
    hp: 100,
    maxHp: 120,
    shield: kind === 'ash-warder' ? 40 : 0,
    maxShield: kind === 'ash-warder' ? 40 : 0,
    armor: 2,
    hardness: 0.3,
    contactDamage: 12,
    reward: 14,
    isBoss: false,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    summonerBossId,
  };
}

function relativeLuminance(hex: number): number {
  const srgb = [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
  const lin = srgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. T20 Ashencrown P1 heat_flare Cease-Fire Furnace Backfire + 48u Pushback
// ---------------------------------------------------------------------------

describe('Commit #89M4 — Fix #1: T20 Ashencrown P1 heat_flare Furnace Backfire & Pushback Payoff', () => {
  it('emits Boss floating damage popup, interrupt recoil trail, cyan-amber impact ring, 6 shards, metallic clang & 炉膛反噬 -8! callout on P1 backfire + pushback', () => {
    const { s } = mountScene();
    const boss = makeAshencrown({ id: 66101, formIndex: 1, x: TURRET_X, y: 420, shield: 288, maxShield: 288, hp: 7200, maxHp: 7200 });
    s.sim.ashers = [boss];
    s.capturePreStepAsherSnapshots();

    // Simulate #89L3 P1 cease-fire furnace backfire: 8% maxHp (576) drains 288 shield -> 0 + 288 HP -> 6912, plus 48u pushback (y: 420 -> 372)
    boss.shield = 0;
    boss.hp = 6912;
    boss.y = 372;

    clearFx(s);
    const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    const deflectSpy = vi.spyOn(s.soundEngine, 'playBossHeatFlareDeflect');

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1200,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 0,
        backfireShieldDamage: 288,
        counterplayBreak: true,
      } as SimEvent,
    ]);

    expect(deflectSpy).toHaveBeenCalledTimes(1);
    expect(clangSpy).toHaveBeenCalledTimes(1);

    // Boss floating damage popup shows exact 576 total furnace backfire damage
    const popups = s.damageNumberPool.getActiveView();
    const bossPopup = popups.find((p) => p.targetId === String(boss.id));
    expect(bossPopup, 'Ashencrown P1 furnace backfire spawns Boss floating damage popup').toBeDefined();
    expect(bossPopup!.damage).toBe(576);

    // Recoil trail spawned from pre-step y=420 to post-step y=372
    const activeTrails = s.bossInterruptRecoilTrails.filter((t) => t.active && t.bossId === boss.id);
    expect(activeTrails.length, '48u pushback spawns bossInterruptRecoilTrail').toBe(1);
    expect(activeTrails[0]!.fromY).toBe(420);
    expect(activeTrails[0]!.toY).toBe(372);

    // Crisp amber furnace-backfire impact ring on Ashencrown (never punitive 0xf97316 / 0xef4444)
    const bossRings = s.impactRings.filter(
      (r) => r.active && Math.abs(r.x - boss.x) < 1 && Math.abs(r.y - boss.y) < 1,
    );
    expect(bossRings.some((r) => r.color === 0xfbbf24), 'amber furnace backfire ring at Ashencrown').toBe(true);
    expect(bossRings.some((r) => r.color === 0xf97316 || r.color === 0xef4444)).toBe(false);

    // 6 cyan-amber shards emitted on Ashencrown
    const bossShards = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && Math.abs(p.x - boss.x) < 1 && Math.abs(p.y - boss.y) < 1,
    );
    expect(bossShards.length).toBe(6);

    // Callout upgrades to '炉膛反噬 -8!'
    expect(s.sweepCalloutLabel.visible).toBe(true);
    expect(s.sweepCalloutLabel.text).toBe('炉膛反噬 -8!');
    expect(s.sweepCalloutLabel.y).toBeLessThan(DEFENSE_LINE_Y);

    clangSpy.mockRestore();
    deflectSpy.mockRestore();
  });

  it('obeys monotonic flashIntensity (0%..100%, zero 0%->1% cliff) & reducedMotion, skips clang on bare-core HP backfire, and leaves Ironspine/Breachfang at 停火泄压 -12', () => {
    const { s } = mountScene();
    const levels = [0, 0.01, 0.25, 0.5, 1.0] as const;
    let prevLum = -1;

    for (const fi of levels) {
      const boss = makeAshencrown({ id: 66102, formIndex: 1, x: TURRET_X, y: 420, shield: 0, maxShield: 288, hp: 6000, maxHp: 7200 });
      s.sim.ashers = [boss];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi, reducedMotion: false };
      s.capturePreStepAsherSnapshots();
      boss.hp = 5424; // 576 bare-core HP drop, 0 shield drop
      boss.y = 380;
      clearFx(s);

      const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1210,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 0,
          counterplayBreak: true,
        } as SimEvent,
      ]);
      expect(clangSpy, `bare-core HP backfire fi=${fi}: zero clang`).toHaveBeenCalledTimes(0);
      clangSpy.mockRestore();

      const amberRing = s.impactRings.find(
        (r) => r.active && Math.abs(r.x - boss.x) < 1 && Math.abs(r.y - boss.y) < 1 && r.renderColorHint === 0xfbbf24,
      );
      expect(amberRing, `fi=${fi}: spawns furnace-backfire amber ring`).toBeDefined();
      const lum = relativeLuminance(amberRing!.color);
      if (prevLum >= 0) {
        expect(lum, `monotonic luminance at fi=${fi}`).toBeGreaterThanOrEqual(prevLum - 1e-6);
        if (fi === 0.01) {
          expect(lum - prevLum, 'zero 0%->1% cliff').toBeLessThan(0.02);
        }
      }
      prevLum = lum;
    }

    // reducedMotion clamps furnace-backfire ring & shards to calm non-bright ochre
    const bossRm = makeAshencrown({ id: 66103, formIndex: 1, x: TURRET_X, y: 420, shield: 0, hp: 6000, maxHp: 7200 });
    s.sim.ashers = [bossRm];
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
    s.capturePreStepAsherSnapshots();
    bossRm.hp = 5424;
    bossRm.y = 380;
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1220,
        targetId: bossRm.id,
        kind: bossRm.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossRm.x,
        y: bossRm.y,
        value: 0,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    const rmAmberRing = s.impactRings.find(
      (r) => r.active && Math.abs(r.x - bossRm.x) < 1 && r.renderColorHint === 0xfbbf24,
    );
    expect(rmAmberRing?.bright).toBe(false);
    expect(rmAmberRing?.color).toBe(0xd99226);

    // Non-Ashencrown (Ironspine P2) preserves exact '停火泄压 -12' with zero backfire popup/trail/clang
    const iron = makeIronspine({ id: 66104, formIndex: 2, x: TURRET_X, y: 360, shield: 120, hp: 1200 });
    s.sim.tide = 5;
    s.sim.ashers = [iron];
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    const ironClangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1230,
        targetId: iron.id,
        kind: iron.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: iron.x,
        y: iron.y,
        value: 0,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(s.sweepCalloutLabel.text).toBe('停火泄压 -12');
    expect(s.damageNumberPool.getActiveView().length).toBe(0);
    expect(s.bossInterruptRecoilTrails.some((t) => t.active)).toBe(false);
    expect(ironClangSpy).toHaveBeenCalledTimes(0);
    ironClangSpy.mockRestore();
  });

  it('R2 P1-1 & P1-2: subtracts same-tick direct hits, prevents false minHpFloor backfire/spurious clang/run_end popup, and preserves monotonic cyan recoil trail across fi=0..1', () => {
    const { s } = mountScene();

    // (a) Same-tick direct hit (100 shield + 50 hp) + furnace backfire (188 shield + 388 hp = 576 net):
    // popup must report net 576 (zero double-count of the direct hit's 150)
    const bossHit = makeAshencrown({
      id: 66105,
      formIndex: 1,
      x: TURRET_X,
      y: 420,
      shield: 288,
      maxShield: 288,
      hp: 6800,
      maxHp: 7200,
    });
    s.sim.ashers = [bossHit];
    s.capturePreStepAsherSnapshots();
    bossHit.shield = 0; // -288 total = -100 direct hit + -188 furnace backfire
    bossHit.hp = 6362; // -438 total = -50 direct hit + -388 furnace backfire
    bossHit.y = 372; // 48u pushback
    clearFx(s);

    const clangHitSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 1240,
        targetId: bossHit.id,
        x: bossHit.x,
        y: bossHit.y,
        damage: 150,
        shieldDamage: 100,
        hpDamage: 50,
        isCrit: false,
        armorMitigated: 0,
        hardness: 0.4,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1240,
        targetId: bossHit.id,
        kind: bossHit.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossHit.x,
        y: bossHit.y,
        value: 0,
        backfireShieldDamage: 188,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    const backfirePopups = s.damageNumberPool
      .getActiveView()
      .filter((p) => p.targetId === String(bossHit.id));
    expect(
      backfirePopups.some((p) => p.damage === 576),
      'backfire popup reports exact net 576 without double-counting direct hit 150',
    ).toBe(true);
    expect(
      backfirePopups.some((p) => p.damage >= 700),
      'must not inflate backfire popup with same-tick direct hit damage',
    ).toBe(false);
    expect(clangHitSpy).toHaveBeenCalledTimes(1);
    clangHitSpy.mockRestore();

    // (b) P1 at minHpFloor with shield=0 & standoff recoil=0: same-tick direct hit must NOT falsely trigger furnace backfire
    const bossFloor = makeAshencrown({
      id: 66106,
      formIndex: 1,
      x: TURRET_X,
      y: 360,
      shield: 0,
      maxShield: 288,
      hp: 4753,
      maxHp: 7200,
    });
    s.sim.ashers = [bossFloor];
    s.capturePreStepAsherSnapshots();
    bossFloor.hp = 4673; // 80 HP solely from same-tick direct hit
    clearFx(s);
    const floorClangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 1245,
        targetId: bossFloor.id,
        x: bossFloor.x,
        y: bossFloor.y,
        damage: 80,
        shieldDamage: 0,
        hpDamage: 80,
        isCrit: false,
        armorMitigated: 0,
        hardness: 0.4,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1245,
        targetId: bossFloor.id,
        kind: bossFloor.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossFloor.x,
        y: bossFloor.y,
        value: 0,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(s.sweepCalloutLabel.text, 'zero furnace backfire stays 停火泄压 -8').toBe('停火泄压 -8');
    expect(
      s.impactRings.some(
        (r) =>
          r.active &&
          Math.abs(r.x - bossFloor.x) < 1 &&
          Math.abs(r.y - bossFloor.y) < 1 &&
          r.renderColorHint === 0xfbbf24,
      ),
      'no false amber backfire ring at minHpFloor',
    ).toBe(false);
    expect(floorClangSpy).toHaveBeenCalledTimes(0);
    floorClangSpy.mockRestore();

    // (c) Direct hit breaks remaining shield while furnace backfire deals HP + pushback only:
    // zero spurious playShieldBlockClang & recoil trail stays canonical amber (0xfbbf24)
    const bossDirectBreak = makeAshencrown({
      id: 66107,
      formIndex: 1,
      x: TURRET_X,
      y: 420,
      shield: 120,
      maxShield: 288,
      hp: 6500,
      maxHp: 7200,
    });
    s.sim.ashers = [bossDirectBreak];
    s.capturePreStepAsherSnapshots();
    bossDirectBreak.shield = 0; // 120 shield broken by direct hit
    bossDirectBreak.hp = 5924; // 576 HP from furnace backfire
    bossDirectBreak.y = 372;
    clearFx(s);
    const directBreakClangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 1250,
        targetId: bossDirectBreak.id,
        x: bossDirectBreak.x,
        y: bossDirectBreak.y,
        damage: 120,
        shieldDamage: 120,
        hpDamage: 0,
        isCrit: false,
        armorMitigated: 0,
        hardness: 0.4,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1250,
        targetId: bossDirectBreak.id,
        kind: bossDirectBreak.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossDirectBreak.x,
        y: bossDirectBreak.y,
        value: 0,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(directBreakClangSpy, 'direct-hit shield break must not fire spurious backfire clang').toHaveBeenCalledTimes(0);
    const amberTrail = s.bossInterruptRecoilTrails.find((t) => t.active && t.bossId === bossDirectBreak.id);
    expect(amberTrail?.accentHex).toBe(0xfbbf24);
    directBreakClangSpy.mockRestore();

    // (d) Same-tick run_end later in events[] suppresses backfire damage popup
    const bossRunEnd = makeAshencrown({
      id: 66108,
      formIndex: 1,
      x: TURRET_X,
      y: 420,
      shield: 288,
      maxShield: 288,
      hp: 6500,
      maxHp: 7200,
    });
    s.sim.ashers = [bossRunEnd];
    s.capturePreStepAsherSnapshots();
    bossRunEnd.shield = 0;
    bossRunEnd.hp = 6212;
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1255,
        targetId: bossRunEnd.id,
        kind: bossRunEnd.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossRunEnd.x,
        y: bossRunEnd.y,
        value: 0,
        backfireShieldDamage: 288,
        counterplayBreak: true,
      } as SimEvent,
      {
        type: 'run_end',
        tick: 1255,
        outcome: 'defeat',
        finalTide: 20,
        kills: 0,
        score: 0,
      } as SimEvent,
    ]);
    expect(
      s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossRunEnd.id)).length,
      'run_end later in same batch suppresses backfire popup',
    ).toBe(0);

    // (e) P1-2: shield-backfire recoil trail preserves canonical cyan across fi = 0, 0.01, 0.25, 0.5, 1.0 with monotonic luminance
    const levels = [0, 0.01, 0.25, 0.5, 1.0] as const;
    let prevCyanLum = -1;
    for (const fi of levels) {
      const bossTrail = makeAshencrown({
        id: 66109,
        formIndex: 1,
        x: TURRET_X,
        y: 420,
        shield: 288,
        maxShield: 288,
        hp: 6500,
        maxHp: 7200,
      });
      s.sim.ashers = [bossTrail];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi, reducedMotion: false };
      s.capturePreStepAsherSnapshots();
      bossTrail.shield = 0;
      bossTrail.hp = 6212;
      bossTrail.y = 372;
      clearFx(s);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1260,
          targetId: bossTrail.id,
          kind: bossTrail.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: bossTrail.x,
          y: bossTrail.y,
          value: 0,
          backfireShieldDamage: 288,
          counterplayBreak: true,
        } as SimEvent,
      ]);
      const spawned = s.bossInterruptRecoilTrails.find((t) => t.active && t.bossId === bossTrail.id);
      expect(spawned?.accentHex, `fi=${fi}: canonical cyan tag hex 0x7dd3fc`).toBe(0x7dd3fc);

      s.worldGfx.clear();
      s.drawBossInterruptRecoilTrails(s.worldGfx, fi > 0, fi, false);
      const brightOp = s.worldGfx.ops.find((o) => o.color !== BOSS_RING_BACKING_COLOR);
      expect(brightOp, `fi=${fi}: renders bright cyan recoil trail`).toBeDefined();
      const c = brightOp!.color;
      const rChan = (c >> 16) & 0xff;
      const bChan = c & 0xff;
      expect(bChan, `fi=${fi}: cyan hue (B=${bChan} > R=${rChan}, hex=0x${c.toString(16)})`).toBeGreaterThan(rChan);
      const lum = relativeLuminance(c);
      if (prevCyanLum >= 0) {
        expect(lum, `fi=${fi}: monotonic cyan recoil luminance`).toBeGreaterThanOrEqual(prevCyanLum - 1e-6);
        if (fi === 0.01) {
          expect(Math.abs(lum - prevCyanLum), 'zero 0%->1% recoil trail luminance cliff').toBeLessThan(0.02);
        }
      }
      prevCyanLum = lum;
    }
  });
});

// ---------------------------------------------------------------------------
// 2. T20 Ashencrown P2/P3 Escort-Kill Backlash Payoff
// ---------------------------------------------------------------------------

describe('Commit #89M4 — Fix #2: T20 Ashencrown P2/P3 Escort-Kill Backlash Payoff', () => {
  it('emits backlash ring, 6 cyan-amber shards, shake, clang, Boss damage popup & 卫队反噬! on P2 ash-warder kill and P3 flare-skitter kill', () => {
    const { s } = mountScene();
    const boss = makeAshencrown({ id: 66201, formIndex: 2, x: TURRET_X, y: 340, shield: 720, maxShield: 720, hp: 4752, maxHp: 7200 });
    const warder = makeSummonedEscort(66211, boss.id, 'ash-warder', TURRET_X - 88, 410);
    s.sim.ashers = [boss, warder];
    s.capturePreStepAsherSnapshots();

    // Simulate #89L3 12% maxHp (864) backlash: 720 shield -> 0, 144 HP -> 4608, warder removed
    boss.shield = 0;
    boss.hp = 4608;
    s.sim.ashers = [boss];
    clearFx(s);

    const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    const shakeSpy = vi.spyOn(s, 'considerCustomShake');

    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1300,
        targetId: warder.id,
        x: warder.x,
        y: warder.y,
        radius: warder.radius,
        kind: warder.kind,
        isBoss: false,
        overkillDamage: 12,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);

    expect(clangSpy, 'shield drop triggers playShieldBlockClang').toHaveBeenCalledTimes(1);
    expect(shakeSpy).toHaveBeenCalledWith(2.0, Math.PI / 2, 100);

    const bossRings = s.impactRings.filter(
      (r) => r.active && Math.abs(r.x - boss.x) < 1 && Math.abs(r.y - boss.y) < 1,
    );
    expect(bossRings.length).toBe(1);

    const bossShards = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && Math.abs(p.x - boss.x) < 1 && Math.abs(p.y - boss.y) < 1,
    );
    expect(bossShards.length).toBe(6);

    const bossPopup = s.damageNumberPool.getActiveView().find((p) => p.targetId === String(boss.id));
    expect(bossPopup, 'spawns backlash damage popup on Ashencrown').toBeDefined();
    expect(bossPopup!.damage).toBe(864);

    expect(s.sweepCalloutLabel.visible).toBe(true);
    expect(s.sweepCalloutLabel.text).toBe('卫队反噬!');

    clangSpy.mockRestore();
    shakeSpy.mockRestore();

    // P3 bare-core flare-skitter kill (7% = 504 HP, 0 shield drop -> 0 clang)
    const bossP3 = makeAshencrown({ id: 66202, formIndex: 3, x: TURRET_X, y: 380, shield: 0, maxShield: 864, hp: 2200, maxHp: 7200 });
    const skitter = makeSummonedEscort(66212, bossP3.id, 'flare-skitter', TURRET_X + 76, 460);
    s.sim.ashers = [bossP3, skitter];
    s.capturePreStepAsherSnapshots();
    bossP3.hp = 1696; // 504 HP drop
    s.sim.ashers = [bossP3];
    clearFx(s);

    const p3ClangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1310,
        targetId: skitter.id,
        x: skitter.x,
        y: skitter.y,
        radius: skitter.radius,
        kind: skitter.kind,
        isBoss: false,
        overkillDamage: 8,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);
    expect(p3ClangSpy, 'bare-core P3 escort backlash does not clang').toHaveBeenCalledTimes(0);
    const p3Popup = s.damageNumberPool.getActiveView().find((p) => p.targetId === String(bossP3.id));
    expect(p3Popup?.damage).toBe(504);
    expect(s.sweepCalloutLabel.text).toBe('卫队反噬!');
    p3ClangSpy.mockRestore();
  });

  it('dedups same-tick twin escort kills into 1 ring, 6 shards & 1 popup, respects interrupt/vent callout priority, and never bleeds to non-Ashencrown or Form 1', () => {
    const { s } = mountScene();
    const boss = makeAshencrown({ id: 66203, formIndex: 2, x: TURRET_X, y: 340, shield: 720, maxShield: 720, hp: 4752, maxHp: 7200 });
    const husk1 = makeSummonedEscort(66221, boss.id, 'fissure-husk', TURRET_X - 75, 420);
    const husk2 = makeSummonedEscort(66222, boss.id, 'fissure-husk', TURRET_X + 75, 420);
    s.sim.ashers = [boss, husk1, husk2];
    s.capturePreStepAsherSnapshots();

    // Both husks die on same tick: 2 * 5% = 720 shield drop
    boss.shield = 0;
    s.sim.ashers = [boss];
    clearFx(s);

    const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1320,
        targetId: husk1.id,
        x: husk1.x,
        y: husk1.y,
        radius: husk1.radius,
        kind: husk1.kind,
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
      {
        type: 'kill',
        tick: 1320,
        targetId: husk2.id,
        x: husk2.x,
        y: husk2.y,
        radius: husk2.radius,
        kind: husk2.kind,
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);

    const bossRings = s.impactRings.filter(
      (r) => r.active && Math.abs(r.x - boss.x) < 1 && Math.abs(r.y - boss.y) < 1,
    );
    const bossShards = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && Math.abs(p.x - boss.x) < 1 && Math.abs(p.y - boss.y) < 1,
    );
    const bossPopups = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(boss.id));

    expect(bossRings.length, 'twin escort kills dedup to 1 backlash ring').toBe(1);
    expect(bossShards.length, 'twin escort kills dedup to 6 shards').toBe(6);
    expect(bossPopups.length, 'twin escort kills dedup to 1 Boss popup').toBe(1);
    expect(bossPopups[0]!.damage).toBe(720);
    expect(clangSpy, 'twin escort kills dedup to 1 clang').toHaveBeenCalledTimes(1);
    expect(s.sweepCalloutLabel.text).toBe('卫队反噬!');
    clangSpy.mockRestore();

    // Priority guard: higher-priority charge_interrupt on SAME tick (even AFTER kill in events[]) wins over '卫队反噬!'
    const bossPri = makeAshencrown({
      id: 66204,
      formIndex: 2,
      x: TURRET_X,
      y: 340,
      shield: 720,
      maxShield: 720,
      hp: 4752,
      maxHp: 7200,
      telegraphKind: 'ranged_barrage',
    });
    const warderPri = makeSummonedEscort(66223, bossPri.id, 'ash-warder', TURRET_X - 80, 410);
    s.sim.ashers = [bossPri, warderPri];
    s.capturePreStepAsherSnapshots();
    bossPri.shield = 200;
    s.sim.ashers = [bossPri];
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1330,
        targetId: warderPri.id,
        x: warderPri.x,
        y: warderPri.y,
        radius: warderPri.radius,
        kind: warderPri.kind,
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1330,
        targetId: bossPri.id,
        kind: bossPri.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossPri.x,
        y: bossPri.y,
        value: 54,
        backfireShieldDamage: 216,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(s.sweepCalloutBossKind).toBe('interrupt');
    expect(s.sweepCalloutLabel.text).not.toBe('卫队反噬!');
    // R2 P1-3 + R69 #2: charge_interrupt emits its own 216 backfire popup AND net escort backlash subtracts 216 (520 - 216 = 304, never 520!)
    const priPopups = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossPri.id));
    expect(
      priPopups.map((p) => p.damage),
      'emits [216 charge_interrupt, 304 net escort backlash] with zero double-counting',
    ).toEqual([216, 304]);

    // R2 P1-3: when total shield drop equals charge_interrupt's backfireShieldDamage (0 actual escort backlash),
    // zero false backlash ring/popup and zero duplicate playShieldBlockClang
    const bossZeroNet = makeAshencrown({
      id: 66207,
      formIndex: 2,
      x: TURRET_X,
      y: 340,
      shield: 216,
      maxShield: 720,
      hp: 4752,
      maxHp: 7200,
      telegraphKind: 'ranged_barrage',
    });
    const warderZeroNet = makeSummonedEscort(66226, bossZeroNet.id, 'ash-warder', TURRET_X - 80, 410);
    s.sim.ashers = [bossZeroNet, warderZeroNet];
    s.capturePreStepAsherSnapshots();
    bossZeroNet.shield = 0; // 100% from charge_interrupt backfireShieldDamage=216
    s.sim.ashers = [bossZeroNet];
    clearFx(s);
    const zeroNetClangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1332,
        targetId: warderZeroNet.id,
        x: warderZeroNet.x,
        y: warderZeroNet.y,
        radius: warderZeroNet.radius,
        kind: warderZeroNet.kind,
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1332,
        targetId: bossZeroNet.id,
        kind: bossZeroNet.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossZeroNet.x,
        y: bossZeroNet.y,
        value: 54,
        backfireShieldDamage: 216,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    // R2 P1-3 + R69 #2: charge_interrupt emits its own [216] popup while 0 net escort backlash emits ZERO duplicate backlash popup
    expect(
      s.damageNumberPool
        .getActiveView()
        .filter((p) => p.targetId === String(bossZeroNet.id))
        .map((p) => p.damage),
      'only charge_interrupt [216] emitted; zero duplicate escort backlash popup',
    ).toEqual([216]);
    expect(
      zeroNetClangSpy.mock.calls.length,
      'zero duplicate clang from escort backlash when shield drop was 100% charge_interrupt',
    ).toBeLessThanOrEqual(1);
    zeroNetClangSpy.mockRestore();

    // R2 P1-3: early-guard parity with sim/tidebringer.ts:812-817 (!isBossEntering & shieldTetherReduction <= 0)
    const bossTethered = makeAshencrown({
      id: 66208,
      formIndex: 2,
      x: TURRET_X,
      y: 340,
      shield: 720,
      maxShield: 720,
      hp: 4752,
      maxHp: 7200,
      shieldTetherReduction: 0.4,
    });
    const warderTethered = makeSummonedEscort(66227, bossTethered.id, 'ash-warder', TURRET_X - 80, 410);
    s.sim.ashers = [bossTethered, warderTethered];
    s.capturePreStepAsherSnapshots();
    bossTethered.shield = 520;
    s.sim.ashers = [bossTethered];
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1334,
        targetId: warderTethered.id,
        x: warderTethered.x,
        y: warderTethered.y,
        radius: warderTethered.radius,
        kind: warderTethered.kind,
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);
    expect(
      s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossTethered.id)).length,
      'shieldTetherReduction > 0 skips escort-backlash FX',
    ).toBe(0);

    // Zero bleed to non-Ashencrown Boss (Ironspine) and Ashencrown Form 1
    const iron = makeIronspine({ id: 66205, formIndex: 2, x: TURRET_X, y: 340, shield: 120, hp: 1200 });
    const ironEscort = makeSummonedEscort(66224, iron.id, 'fissure-husk', TURRET_X - 70, 410);
    s.sim.tide = 5;
    s.sim.ashers = [iron, ironEscort];
    s.capturePreStepAsherSnapshots();
    iron.shield = 20;
    s.sim.ashers = [iron];
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1340,
        targetId: ironEscort.id,
        x: ironEscort.x,
        y: ironEscort.y,
        radius: ironEscort.radius,
        kind: ironEscort.kind,
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);
    expect(s.sweepCalloutLabel.text).not.toBe('卫队反噬!');
    expect(s.damageNumberPool.getActiveView().length).toBe(0);

    const crownP1 = makeAshencrown({ id: 66206, formIndex: 1, x: TURRET_X, y: 340, shield: 288, hp: 6000 });
    const p1Escort = makeSummonedEscort(66225, crownP1.id, 'fissure-husk', TURRET_X - 70, 410);
    s.sim.tide = 20;
    s.sim.ashers = [crownP1, p1Escort];
    s.capturePreStepAsherSnapshots();
    crownP1.shield = 100;
    s.sim.ashers = [crownP1];
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1350,
        targetId: p1Escort.id,
        x: p1Escort.x,
        y: p1Escort.y,
        radius: p1Escort.radius,
        kind: p1Escort.kind,
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);
    expect(s.sweepCalloutLabel.text).not.toBe('卫队反噬!');
    expect(s.damageNumberPool.getActiveView().length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. Form I/II/III Transient Banner Subtitle Deduplication Guard
// ---------------------------------------------------------------------------

describe('Commit #89M4 — Fix #3: Phase Banner Subtitle Deduplication & Locked-Contract Guard', () => {
  it('teaches P1 heat_flare cease-fire backfire concisely while keeping 82% and preserving locked P2/P3 assertions', () => {
    const { s } = mountScene();
    const p1 = s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 1);
    expect(p1).toContain('82%');
    expect(p1).toContain('停火');
    expect(p1).not.toBe('炮台被动散热降至 82%');
    expect(p1.length).toBeLessThanOrEqual(24);

    // Locked Form 2 & Form 3 subtitles preserved intact
    expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 2)).toBe(
      '灰潮提速15%｜齐射蓄力打断反噬30%护盾',
    );
    expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
      '产热+18%·≥50%伤+50%｜可断冲锋',
    );
  });
});

// ---------------------------------------------------------------------------
// 4A. heat_flare Shrinking Ring vs Progress Arc Strict 2-Pass (teleProgress=0.92)
// ---------------------------------------------------------------------------

describe('Commit #89M4 — Fix #4A: heat_flare Shrinking Ring vs Progress Arc Strict 2-Pass', () => {
  it('emits ALL dark 0x0d1015 backings for shrinking ring + progress arc strictly BEFORE ANY bright warnColor foreground at teleProgress=0.92', () => {
    const { s } = mountScene();
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    s.sim.turret.heat = 20; // well below overheat cap so dangerRing doesn't mix in

    const cx = TURRET_X;
    const cy = 340;
    const boss = makeAshencrown({
      id: 66401,
      formIndex: 1,
      x: cx,
      y: cy,
      shield: 0,
      maxShield: 288,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 4, // teleProgress = 1 - 4/54 = 0.9259 >= 0.92!
      telegraphTotalTicks: 54,
    });
    s.sim.ashers = [boss];

    // Measure baseline body op count without heat_flare telegraph
    const bossNoTele = makeAshencrown({
      id: 66402,
      formIndex: 1,
      x: cx,
      y: cy,
      shield: 0,
      maxShield: 288,
      telegraphKind: null,
      telegraphTicksLeft: 0,
      telegraphTotalTicks: 0,
    });
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, bossNoTele, cx, cy, 1, 'full', true);
    const bodyOpCount = s.worldGfx.ops.length;

    // Draw with heat_flare telegraph at teleProgress ~ 0.926
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, cx, cy, 1, 'full', true);
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);

    const teleOps = s.worldGfx.ops.slice(bodyOpCount);
    const darkIndices: number[] = [];
    const brightIndices: number[] = [];
    for (let i = 0; i < teleOps.length; i += 1) {
      const op = teleOps[i]!;
      if (op.color === BOSS_RING_BACKING_COLOR) {
        darkIndices.push(i);
      } else {
        brightIndices.push(i);
      }
    }

    expect(darkIndices.length, 'heat_flare telegraph emits dark 0x0d1015 backings for ring + arc').toBeGreaterThan(20);
    expect(brightIndices.length, 'heat_flare telegraph emits bright warnColor foregrounds for ring + arc').toBeGreaterThan(20);
    const lastDarkIdx = darkIndices[darkIndices.length - 1]!;
    const firstBrightIdx = brightIndices[0]!;
    expect(
      lastDarkIdx,
      `Strict 2-Pass: ALL heat_flare dark backings (last=${lastDarkIdx}) must precede ALL bright foregrounds (first=${firstBrightIdx})`,
    ).toBeLessThan(firstBrightIdx);
  });
});

// ---------------------------------------------------------------------------
// 4B. Dual-Slot Overlapping drawBossInterruptRecoilTrails Strict 2-Pass
// ---------------------------------------------------------------------------

describe('Commit #89M4 — Fix #4B: Dual-Slot Overlapping drawBossInterruptRecoilTrails Strict 2-Pass', () => {
  it('emits ALL dark 0x0d1015 backings across all active slots BEFORE ANY bright accent foreground', () => {
    const { s } = mountScene();
    clearFx(s);

    // Spawn 2 overlapping recoil trails (slot 0 amber, slot 1 cyan)
    s.spawnBossInterruptRecoilTrail(66501, TURRET_X, 460, 380, 48, 0xfbbf24, 240);
    s.spawnBossInterruptRecoilTrail(66502, TURRET_X + 6, 440, 355, 48, 0x7dd3fc, 240);

    s.worldGfx.clear();
    s.drawBossInterruptRecoilTrails(s.worldGfx, true, 1.0, true);

    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);

    const ops = s.worldGfx.ops;
    const darkIndices: number[] = [];
    const brightIndices: number[] = [];
    const brightColors = new Set<number>();

    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i]!;
      if (op.color === BOSS_RING_BACKING_COLOR) {
        darkIndices.push(i);
      } else {
        brightIndices.push(i);
        brightColors.add(op.color);
      }
    }

    expect(darkIndices.length, 'both slots emit dark skid rails + echo backings').toBeGreaterThan(20);
    expect(brightIndices.length, 'both slots emit bright skid rails + echo foregrounds').toBeGreaterThan(20);
    expect(brightColors.size, 'both amber and cyan foreground accents emitted').toBe(2);

    const lastDarkIdx = darkIndices[darkIndices.length - 1]!;
    const firstBrightIdx = brightIndices[0]!;
    expect(
      lastDarkIdx,
      `Strict 2-Pass: ALL dual-slot recoil dark backings (last=${lastDarkIdx}) must precede ALL bright foregrounds (first=${firstBrightIdx})`,
    ).toBeLessThan(firstBrightIdx);
  });
});
