import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  COMBAT_PARTICLE_HARD_CAP,
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  type AccessibilitySettings,
  type CombatParticlePriority,
  type DamageNumberPool,
  type HitFlashController,
} from '../src/render/index.ts';
import {
  BOSS_SURGE_SNARE_FLOOR_MULT,
  DEFENSE_LINE_Y,
  TICK_RATE,
  TURRET_X,
  createSimState,
  getOrCreateExpansionMods,
  maybeTriggerTidebringerChargeInterrupt,
  stepSim,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (matches boss-r66-ashencrown-feel.test.ts)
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
  computeBossLungeSnareMult,
  computeBossLungeTerminusY,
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

interface HpTrailEntry {
  ratio: number;
  holdMs: number;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  kind: 'spark' | 'shard' | 'steam';
  priority: CombatParticlePriority;
  clipToHighway?: boolean;
  bright?: boolean;
  renderColorHint?: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  worldGfx: InstanceType<typeof MockGraphics>;
  damageNumberPool: DamageNumberPool;
  hitFlashController: HitFlashController;
  hpTrailMap: Map<number, HpTrailEntry>;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  particleCursor: number;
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
  countActiveCombatParticles: () => number;
  spawnParticle: (
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: number,
    lifeMs: number,
    kind: ParticleSlot['kind'],
    clipToHighway?: boolean,
    bright?: boolean,
    renderColorHint?: number,
    priority?: CombatParticlePriority,
    knownActiveCombat?: number,
  ) => boolean;
  syncBossDeathFxA11yScratch: (source: AccessibilitySettings) => AccessibilitySettings;
  applyAshencrownEscortBacklashFx: (
    bossId: number,
    events: readonly SimEvent[],
    bossFxFi: number,
    hasBossPhaseChangeInBatch: boolean,
  ) => void;
  capturePreStepAsherSnapshots: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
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
    flashIntensity: 1,
    shakeEnabled: true,
    reducedMotion: false,
  };
  return { scene, s };
}

function makeAshencrown(overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
  const formIndex = overrides.formIndex ?? 1;
  const phase = def.phases[Math.max(0, Math.min(2, formIndex - 1))]!;
  return {
    id: 68001,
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
    shield: 0,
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
    formIndex,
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

function makeVeilcaster(overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
  const formIndex = overrides.formIndex ?? 2;
  const phase = def.phases[Math.max(0, Math.min(2, formIndex - 1))]!;
  return {
    id: 68002,
    kind: 'tidebringer-veilcaster',
    name: def.name,
    archetype: 'warden',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 0,
    radius: def.bodyRadius,
    hp: 2000,
    maxHp: def.baseHp,
    shield: 400,
    maxShield: 400,
    shieldDamageReduction: phase.shieldDamageReduction,
    armor: 0,
    hardness: phase.armorHardness,
    baseHardness: phase.armorHardness,
    speed: phase.speed,
    contactDamage: def.contactDamage,
    reward: 0,
    isBoss: true,
    tidebringerId: 'tidebringer-veilcaster',
    formIndex,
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

function makeEscort(id: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'fissure-husk',
    name: '裂隙壳',
    archetype: 'crawler',
    x: TURRET_X + 60,
    y: 420,
    vx: 0,
    vy: 28,
    radius: 16,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.15,
    speed: 28,
    contactDamage: 12,
    reward: 6,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

function clearFx(s: SceneInternals): void {
  for (const r of s.impactRings) r.active = false;
  for (const t of s.bossInterruptRecoilTrails) t.active = false;
  s.damageNumberPool.clear();
  s.hitFlashController.reset();
  s.hpTrailMap.clear();
  s.sweepCalloutTimerMs = 0;
  s.sweepCalloutIsBossPriority = false;
  s.sweepCalloutBossKind = null;
  s.sweepCalloutLabel.setText('');
  s.sweepCalloutLabel.setVisible(false);
  s.coolantBackwashSweepBrightCooldownMs = 0;
  s.hitImpactRingBrightCooldownMs = 0;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. [R68 #1 · P1 · Class 3] #374 Render–Sim Parity in computeBossLungeSnareMult
// ---------------------------------------------------------------------------

describe('[R68 #1 · P1 · Class 3] computeBossLungeSnareMult includes #60 Gravity Barricade & #47 Electric Filament with exact Boss 50% attenuation & piecewise parity', () => {
  it('applies exact Boss 50% attenuation + kbResist formula for #60 barricade & #47 filament in constant-mult and 5-channel piecewise modes (with & without finalTickKbResist)', () => {
    // Constant-mult mode: #60 Gravity Barricade (floored at BOSS_SURGE_SNARE_FLOOR_MULT during surge body)
    const barMultFloored = computeBossLungeSnareMult(
      {
        barricadeSlowTicksLeft: 45,
        barricadeSlowSpeedMult: 0.5,
        kbResist: 0.4,
      },
      0.4,
    );
    // bossAdj = 1 - (1 - 0.5)*0.5 = 0.75; raw eff = 1 - 0.25*0.8 = 0.80 -> floored at 0.90
    expect(barMultFloored).toBeCloseTo(BOSS_SURGE_SNARE_FLOOR_MULT, 10);

    // Above-floor #60 verifies exact Boss 50% attenuation + kbResist formula
    const barMultAboveFloor = computeBossLungeSnareMult(
      {
        barricadeSlowTicksLeft: 45,
        barricadeSlowSpeedMult: 0.8,
        kbResist: 0.4,
      },
      0.4,
    );
    // bossAdj = 1 - (1 - 0.8)*0.5 = 0.90; eff = 1 - (1 - 0.90)*(1 - 0.5*0.4) = 1 - 0.10*0.8 = 0.92
    expect(barMultAboveFloor).toBeCloseTo(0.92, 10);

    // Constant-mult mode: #47 Electric Filament (floored at 0.90 & unfloored above 0.90)
    const filMultFloored = computeBossLungeSnareMult(
      {
        filamentSlowTicksLeft: 45,
        filamentSlowSpeedMult: 0.6,
        kbResist: 0.6,
      },
      0.6,
    );
    // bossAdj = 1 - (1 - 0.6)*0.5 = 0.80; raw eff = 1 - 0.20*0.7 = 0.86 -> floored at 0.90
    expect(filMultFloored).toBeCloseTo(BOSS_SURGE_SNARE_FLOOR_MULT, 10);

    const filMultAboveFloor = computeBossLungeSnareMult(
      {
        filamentSlowTicksLeft: 45,
        filamentSlowSpeedMult: 0.8,
        kbResist: 0.6,
      },
      0.6,
    );
    // bossAdj = 1 - (1 - 0.8)*0.5 = 0.90; eff = 1 - (1 - 0.90)*(1 - 0.5*0.6) = 1 - 0.10*0.7 = 0.93
    expect(filMultAboveFloor).toBeCloseTo(0.93, 10);

    // Non-finite / expired inputs fail-closed to 1
    expect(
      computeBossLungeSnareMult({
        barricadeSlowTicksLeft: Number.NaN,
        barricadeSlowSpeedMult: 0.4,
        filamentSlowTicksLeft: -3,
        filamentSlowSpeedMult: 0.4,
        kbResist: 0.2,
      }),
    ).toBe(1);
    expect(
      computeBossLungeSnareMult({
        barricadeSlowTicksLeft: 20,
        barricadeSlowSpeedMult: Number.NaN,
        filamentSlowTicksLeft: 20,
        filamentSlowSpeedMult: Number.POSITIVE_INFINITY,
        kbResist: 0.2,
      }),
    ).toBe(1);

    // 5-channel piecewise integration oracle vs computeBossLungeSnareMult across staggered durations
    const surgeKb = 0.9;
    const finalKb = 0.35;
    const hardness = 0.7;
    const teleTicks = 8;
    const durationSec = 0.6; // 36 surge ticks
    const surgeTicks = Math.round(durationSec * TICK_RATE);
    const asher = {
      snareTicksLeft: 18,
      snareSpeedMult: 0.72,
      quenchSlowTicksLeft: 24,
      quenchSlowSpeedMult: 0.64,
      slagBleedSlowTicksLeft: 14,
      slagBleedSlowSpeedMult: 0.55,
      barricadeSlowTicksLeft: 32,
      barricadeSlowSpeedMult: 0.35,
      filamentSlowTicksLeft: 50,
      filamentSlowSpeedMult: 0.42,
      kbResist: finalKb,
      hardness,
    };

    const tickOracle = (useFinalKb: boolean): number => {
      const stationary = teleTicks - 1;
      let sum = 0;
      for (let t = 0; t < surgeTicks; t += 1) {
        const isFinalUnfloored = useFinalKb && t === surgeTicks - 1;
        const kb = isFinalUnfloored ? finalKb : surgeKb;
        const heavy = Math.max(kb, hardness * 0.5);
        const floor = isFinalUnfloored ? 0 : BOSS_SURGE_SNARE_FLOOR_MULT;
        let m = 1;
        if (t < asher.snareTicksLeft - stationary) {
          m = Math.min(m, Math.max(floor, 1 - (1 - asher.snareSpeedMult) * (1 - 0.5 * kb)));
        }
        if (t < asher.quenchSlowTicksLeft - (stationary + 1)) {
          m = Math.min(m, Math.max(floor, 1 - (1 - asher.quenchSlowSpeedMult) * (1 - 0.5 * kb)));
        }
        if (t < asher.slagBleedSlowTicksLeft - (stationary + 1)) {
          m = Math.min(m, Math.max(floor, 1 - (1 - asher.slagBleedSlowSpeedMult) * (1 - 0.5 * heavy)));
        }
        if (t < asher.barricadeSlowTicksLeft - (stationary + 1)) {
          const bossAdj = 1 - (1 - asher.barricadeSlowSpeedMult) * 0.5;
          m = Math.min(m, Math.max(floor, 1 - (1 - bossAdj) * (1 - 0.5 * kb)));
        }
        if (t < asher.filamentSlowTicksLeft - (stationary + 1)) {
          const bossAdj = 1 - (1 - asher.filamentSlowSpeedMult) * 0.5;
          m = Math.min(m, Math.max(floor, 1 - (1 - bossAdj) * (1 - 0.5 * kb)));
        }
        const isFinalUnflooredTick = useFinalKb && t === surgeTicks - 1;
        sum += isFinalUnflooredTick ? m : Math.max(BOSS_SURGE_SNARE_FLOOR_MULT, m);
      }
      return sum / surgeTicks;
    };

    expect(
      computeBossLungeSnareMult(asher, surgeKb, teleTicks, durationSec),
      '5-channel piecewise average without finalTickKbResist matches tick-by-tick oracle',
    ).toBeCloseTo(tickOracle(false), 11);

    expect(
      computeBossLungeSnareMult(asher, surgeKb, teleTicks, durationSec, finalKb),
      '5-channel piecewise average with finalTickKbResist matches tick-by-tick oracle',
    ).toBeCloseTo(tickOracle(true), 11);
  });

  it('matches live stepSim T5 Ironspine P3 & T15 Breachfang P3 surge displacement within < 1.0px under #60 Barricade & #47 Filament with zero false isWallDanger', () => {
    const runLiveSurgeCase = (opts: {
      readonly label: string;
      readonly bossId: 'tidebringer-ironspine' | 'tidebringer-breachfang';
      readonly teleTicks: number;
      readonly barricadeSlowTicksLeft?: number;
      readonly barricadeSlowSpeedMult?: number;
      readonly filamentSlowTicksLeft?: number;
      readonly filamentSlowSpeedMult?: number;
    }) => {
      const def = TIDEBRINGER_BY_ID[opts.bossId];
      const phase = def.phases[2]!;
      const pressure = phase.pressure!;
      if (pressure.kind !== 'lunge_surge') {
        throw new Error(`Expected lunge_surge on ${opts.bossId} P3`);
      }

      const surgeTicks = Math.max(1, Math.round(pressure.durationSec * TICK_RATE));
      const fullUnsnaredDist = phase.speed * pressure.speedMultiplier * pressure.durationSec;
      // Place Boss so unsnared surge WOULD breach defenseLineY (isWallDanger=true),
      // while #60/#47 slow (respecting #390 BOSS_SURGE_SNARE_FLOOR_MULT=0.90 on surge body ticks)
      // keeps actual terminus safely above defenseLineY (isWallDanger=false).
      const startY = DEFENSE_LINE_Y - fullUnsnaredDist + 2;

      const state = createSimState(6801);
      getOrCreateExpansionMods(state);
      state.phase = 'combat';
      state.tide = opts.bossId === 'tidebringer-ironspine' ? 5 : 15;
      state.tideState.pendingSpawns = [];
      state.tideState.totalToSpawn = 1;
      state.tideState.spawnedCount = 1;

      const boss: Asher = {
        id: 68100,
        kind: def.id,
        name: def.name,
        archetype: 'warden',
        x: TURRET_X,
        y: startY,
        vx: 0,
        vy: 0,
        radius: def.bodyRadius,
        hp: Math.round(def.baseHp * 0.25),
        maxHp: def.baseHp,
        shield: 0,
        maxShield: 100,
        shieldDamageReduction: phase.shieldDamageReduction,
        armor: 0,
        hardness: phase.armorHardness,
        baseHardness: phase.armorHardness,
        speed: phase.speed,
        contactDamage: def.contactDamage,
        reward: 0,
        isBoss: true,
        tidebringerId: def.id,
        formIndex: 3,
        kbResist: phase.knockbackResist,
        entranceComplete: true,
        hitFlashMs: 0,
        phaseTransitionTicks: 0,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: opts.teleTicks,
        telegraphTotalTicks: Math.round(pressure.telegraphSec * TICK_RATE),
        telegraphDamageTaken: 0,
        telegraphShieldDamageTaken: 0,
        surgeTicksLeft: 0,
        pressureCooldownTicks: 260,
        barricadeSlowTicksLeft: opts.barricadeSlowTicksLeft ?? 0,
        barricadeSlowSpeedMult: opts.barricadeSlowSpeedMult ?? 1,
        filamentSlowTicksLeft: opts.filamentSlowTicksLeft ?? 0,
        filamentSlowSpeedMult: opts.filamentSlowSpeedMult ?? 1,
      };
      state.ashers = [boss];

      const predictedMult = computeBossLungeSnareMult(
        boss,
        pressure.surgeKnockbackResist,
        boss.telegraphTicksLeft,
        pressure.durationSec,
        phase.knockbackResist,
      );
      expect(predictedMult, `${opts.label}: predicted snare mult < 1`).toBeLessThan(1);

      const predictedTerminusY = computeBossLungeTerminusY(
        boss.y,
        boss.radius,
        boss.speed,
        pressure.speedMultiplier,
        pressure.durationSec,
        DEFENSE_LINE_Y,
        predictedMult,
      );
      const predictedIsWallDanger = predictedTerminusY >= DEFENSE_LINE_Y - 0.5;

      const totalSteps = Math.max(0, opts.teleTicks - 1) + surgeTicks;
      const idleInput = { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 as const };
      for (let i = 0; i < totalSteps; i += 1) {
        stepSim(state, idleInput);
      }

      const simFinalY = boss.y;
      const simReachedWall = simFinalY >= DEFENSE_LINE_Y - 0.5;
      expect(
        Math.abs(predictedTerminusY - simFinalY),
        `${opts.label}: predicted=${predictedTerminusY.toFixed(3)} vs sim=${simFinalY.toFixed(3)} (< 1.0px)`,
      ).toBeLessThan(1.0);
      expect(simReachedWall, `${opts.label}: sim stops short of defenseLineY`).toBe(false);
      expect(predictedIsWallDanger, `${opts.label}: zero false isWallDanger`).toBe(false);
    };

    runLiveSurgeCase({
      label: 'T5 Ironspine P3 + #60 Gravity Barricade (full surge)',
      bossId: 'tidebringer-ironspine',
      teleTicks: 10,
      barricadeSlowTicksLeft: 120,
      barricadeSlowSpeedMult: 0.45,
    });
    runLiveSurgeCase({
      label: 'T5 Ironspine P3 + #47 Electric Filament (mid-surge expiry)',
      bossId: 'tidebringer-ironspine',
      teleTicks: 12,
      filamentSlowTicksLeft: 42,
      filamentSlowSpeedMult: 0.4,
    });
    runLiveSurgeCase({
      label: 'T15 Breachfang P3 + #60 Gravity Barricade (mid-surge expiry)',
      bossId: 'tidebringer-breachfang',
      teleTicks: 8,
      barricadeSlowTicksLeft: 38,
      barricadeSlowSpeedMult: 0.4,
    });
    runLiveSurgeCase({
      label: 'T15 Breachfang P3 + #47 Electric Filament (full surge)',
      bossId: 'tidebringer-breachfang',
      teleTicks: 10,
      filamentSlowTicksLeft: 120,
      filamentSlowSpeedMult: 0.45,
    });
  });
});

// ---------------------------------------------------------------------------
// 2. [R68 #2 · P1 · Class 2] backfireHpDamage Emission & Zero Double-Count
// ---------------------------------------------------------------------------

describe('[R68 #2 · P1 · Class 2] BossAbilityEvent emits backfireHpDamage and prevents same-tick bare-core HP backfire double-counting', () => {
  it('emits exact backfireHpDamage on charge_interrupt (P2 barrage & P3 lunge bare-core) and heat_flare furnace backfire, and omits it when 0', () => {
    // 2A. T20 Ashencrown P2 bare-core ranged_barrage charge_interrupt
    const stateP2 = createSimState(6820);
    stateP2.phase = 'combat';
    stateP2.tide = 20;
    const bossP2 = makeAshencrown({
      id: 68201,
      formIndex: 2,
      hp: 4600,
      shield: 0,
      maxShield: 720,
      telegraphKind: 'ranged_barrage',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 50,
      telegraphDamageTaken: 500, // exceeds 5% threshold of 7200 = 360
      telegraphShieldDamageTaken: 0,
    });
    stateP2.ashers = [bossP2];
    const hpBeforeP2 = bossP2.hp;
    const eventsP2: SimEvent[] = [];
    const triggeredP2 = maybeTriggerTidebringerChargeInterrupt(
      stateP2,
      bossP2,
      0,
      500,
      eventsP2,
    );
    expect(triggeredP2).toBe(true);
    const actualHpDrainP2 = Math.round(hpBeforeP2 - bossP2.hp);
    expect(actualHpDrainP2).toBeGreaterThan(0);
    const ciEvP2 = eventsP2.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(ciEvP2).toBeDefined();
    expect(ciEvP2!.backfireHpDamage).toBe(actualHpDrainP2);

    // 2B. T20 Ashencrown P2 shielded ranged_barrage charge_interrupt -> 0 HP backfire -> backfireHpDamage omitted
    const stateP2Shield = createSimState(6821);
    stateP2Shield.phase = 'combat';
    stateP2Shield.tide = 20;
    const bossP2Shield = makeAshencrown({
      id: 68202,
      formIndex: 2,
      hp: 4600,
      shield: 720,
      maxShield: 720,
      telegraphKind: 'ranged_barrage',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 50,
      telegraphDamageTaken: 500,
      telegraphShieldDamageTaken: 100,
    });
    stateP2Shield.ashers = [bossP2Shield];
    const eventsP2Shield: SimEvent[] = [];
    expect(
      maybeTriggerTidebringerChargeInterrupt(stateP2Shield, bossP2Shield, 720, 500, eventsP2Shield),
    ).toBe(true);
    const ciEvP2Shield = eventsP2Shield.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(ciEvP2Shield).toBeDefined();
    expect(ciEvP2Shield!.backfireShieldDamage).toBeGreaterThan(0);
    expect(ciEvP2Shield!.backfireHpDamage).toBeUndefined();

    // 2C. T20 Ashencrown P3 bare-core lunge_surge charge_interrupt -> backfireHpDamage emitted
    const stateP3 = createSimState(6822);
    stateP3.phase = 'combat';
    stateP3.tide = 20;
    const bossP3 = makeAshencrown({
      id: 68203,
      formIndex: 3,
      hp: 2000,
      shield: 0,
      maxShield: 720,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 25,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: 600,
      telegraphShieldDamageTaken: 0,
    });
    stateP3.ashers = [bossP3];
    const hpBeforeP3 = bossP3.hp;
    const eventsP3: SimEvent[] = [];
    expect(
      maybeTriggerTidebringerChargeInterrupt(stateP3, bossP3, 0, 600, eventsP3),
    ).toBe(true);
    const actualHpDrainP3 = Math.round(hpBeforeP3 - bossP3.hp);
    expect(actualHpDrainP3).toBeGreaterThan(0);
    const ciEvP3 = eventsP3.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(ciEvP3).toBeDefined();
    expect(ciEvP3!.backfireHpDamage).toBe(actualHpDrainP3);

    // 2D. Live stepSim T20 Ashencrown P1 bare-core heat_flare vent -> emits backfireHpDamage
    const stateP1 = createSimState(6823);
    stateP1.phase = 'combat';
    stateP1.tide = 20;
    stateP1.tideState.pendingSpawns = [];
    stateP1.tideState.totalToSpawn = 1;
    stateP1.tideState.spawnedCount = 1;
    stateP1.turret.overheated = false;
    stateP1.turret.shotsFired = 12;
    stateP1.turret.heat = 20;
    stateP1.turret.recoil = 0;
    stateP1.turret.fireCooldown = 0;
    stateP1.turret.ceaseFireTicks = 12;
    const bossP1 = makeAshencrown({
      id: 68204,
      formIndex: 1,
      hp: 6500,
      shield: 0,
      maxShield: 288,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 1,
      telegraphTotalTicks: 54,
    });
    stateP1.ashers = [bossP1];
    const hpBeforeP1 = bossP1.hp;
    const stepEvents = stepSim(stateP1, {
      aimX: TURRET_X,
      aimY: 200,
      holdFire: false,
      throttleTier: 0 as const,
    });
    const actualHpDrainP1 = Math.round(hpBeforeP1 - bossP1.hp);
    expect(actualHpDrainP1).toBeGreaterThan(0);
    const hfEv = stepEvents.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(hfEv).toBeDefined();
    expect(hfEv!.backfireHpDamage).toBe(actualHpDrainP1);

    // 2E. Live stepSim T20 Ashencrown P1 shielded heat_flare vent (shield absorbs 100%) -> backfireHpDamage omitted
    const stateP1Shield = createSimState(6824);
    stateP1Shield.phase = 'combat';
    stateP1Shield.tide = 20;
    stateP1Shield.tideState.pendingSpawns = [];
    stateP1Shield.tideState.totalToSpawn = 1;
    stateP1Shield.tideState.spawnedCount = 1;
    stateP1Shield.turret.overheated = false;
    stateP1Shield.turret.shotsFired = 12;
    stateP1Shield.turret.heat = 20;
    stateP1Shield.turret.recoil = 0;
    stateP1Shield.turret.fireCooldown = 0;
    stateP1Shield.turret.ceaseFireTicks = 12;
    const bossP1Shield = makeAshencrown({
      id: 68205,
      formIndex: 1,
      hp: 6500,
      shield: 900,
      maxShield: 900,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 1,
      telegraphTotalTicks: 54,
    });
    stateP1Shield.ashers = [bossP1Shield];
    const shieldStepEvents = stepSim(stateP1Shield, {
      aimX: TURRET_X,
      aimY: 200,
      holdFire: false,
      throttleTier: 0 as const,
    });
    const hfShieldEv = shieldStepEvents.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(hfShieldEv).toBeDefined();
    expect(hfShieldEv!.backfireShieldDamage).toBeGreaterThan(0);
    expect(hfShieldEv!.backfireHpDamage).toBeUndefined();
  });

  it('eliminates double-counted same-tick charge_interrupt bare-core HP backfire in applyAshencrownEscortBacklashFx and symmetrically in heat_flare', () => {
    const { s } = mountScene();

    // Case A: Bare-core charge_interrupt drains 480 HP on same tick an escort dies with ZERO escort backlash -> 0 escort backlash FX
    const bossA = makeAshencrown({
      id: 68211,
      formIndex: 2,
      x: TURRET_X,
      y: 380,
      hp: 4600,
      shield: 0,
      maxShield: 720,
      telegraphKind: 'ranged_barrage',
    });
    const escortA = makeEscort(68212, { summonerBossId: bossA.id });
    s.sim.ashers = [bossA, escortA];
    s.capturePreStepAsherSnapshots();
    clearFx(s);

    // Boss loses ONLY the 480 HP from charge_interrupt bare-core backfire; escort dies without causing backlash
    bossA.hp = 4120;
    bossA.telegraphKind = null;
    s.sim.ashers = [bossA];

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1201,
        targetId: bossA.id,
        kind: bossA.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossA.x,
        y: bossA.y,
        value: 840,
        backfireHpDamage: 480,
        counterplayBreak: true,
      } as SimEvent,
      {
        type: 'kill',
        tick: 1201,
        targetId: escortA.id,
        kind: escortA.kind,
        x: escortA.x,
        y: escortA.y,
        reward: escortA.reward,
        isBoss: false,
      } as SimEvent,
    ]);

    const popupsA = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossA.id));
    expect(
      popupsA.map((p) => p.damage),
      'only charge_interrupt [480] emitted; zero false escort backlash popup when Boss HP drop is fully explained by charge_interrupt.backfireHpDamage',
    ).toEqual([480]);
    expect(s.sweepCalloutLabel.text).not.toBe('卫队反噬!');

    // Case B: Same-tick charge_interrupt bare-core (480 HP) + genuine escort backlash (210 HP) = 690 total HP drop -> escort popup shows EXACT 210 (not 690!)
    const bossB = makeAshencrown({
      id: 68213,
      formIndex: 3,
      x: TURRET_X,
      y: 380,
      hp: 2000,
      shield: 0,
      maxShield: 720,
      telegraphKind: 'lunge_surge',
    });
    const escortB = makeEscort(68214, { summonerBossId: bossB.id });
    s.sim.ashers = [bossB, escortB];
    s.capturePreStepAsherSnapshots();
    clearFx(s);

    bossB.hp = 2000 - 480 - 210;
    bossB.telegraphKind = null;
    s.sim.ashers = [bossB];

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1202,
        targetId: bossB.id,
        kind: bossB.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossB.x,
        y: bossB.y,
        value: 920,
        backfireHpDamage: 480,
        counterplayBreak: true,
      } as SimEvent,
      {
        type: 'kill',
        tick: 1202,
        targetId: escortB.id,
        kind: escortB.kind,
        x: escortB.x,
        y: escortB.y,
        reward: escortB.reward,
        isBoss: false,
      } as SimEvent,
    ]);

    const popupsB = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossB.id));
    expect(
      popupsB.map((p) => p.damage),
      'emits [480 charge_interrupt, 210 net escort backlash] — never 690 double-counted',
    ).toEqual([480, 210]);

    // Case C: Symmetry in heat_flare — subtracts other.backfireHpDamage AND respects ev.backfireHpDamage
    const bossC = makeAshencrown({
      id: 68215,
      formIndex: 1,
      x: TURRET_X,
      y: 410,
      hp: 6500,
      shield: 0,
      maxShield: 288,
      telegraphKind: 'heat_flare',
    });
    s.sim.ashers = [bossC];
    s.capturePreStepAsherSnapshots();
    clearFx(s);

    // Suppose 400 HP from another trigger + 350 HP from heat_flare = 750 total drop
    bossC.hp = 6500 - 400 - 350;
    bossC.y = 362;
    bossC.telegraphKind = null;
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1203,
        targetId: bossC.id,
        kind: bossC.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossC.x,
        y: bossC.y,
        value: 400,
        backfireHpDamage: 400,
        counterplayBreak: true,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1203,
        targetId: bossC.id,
        kind: bossC.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossC.x,
        y: bossC.y,
        value: 0,
        backfireHpDamage: 350,
        counterplayBreak: true,
      } as SimEvent,
    ]);

    const popupsC = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossC.id));
    expect(
      popupsC.map((p) => p.damage),
      'emits [400 charge_interrupt, 350 net heat_flare] — heat_flare subtracts sibling backfireHpDamage (never 750)',
    ).toEqual([400, 350]);

    // Case D: Synthetic heat_flare carrying ev.backfireHpDamage WITHOUT preStep snapshot respects rawBackfireHp cleanly
    const bossD = makeAshencrown({
      id: 68216,
      formIndex: 1,
      x: TURRET_X,
      y: 410,
      hp: 6150,
      shield: 0,
      maxShield: 288,
    });
    s.sim.ashers = [bossD];
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1204,
        targetId: bossD.id,
        kind: bossD.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossD.x,
        y: bossD.y,
        value: 0,
        backfireHpDamage: 350,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    const popupsD = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossD.id));
    expect(popupsD.length, 'synthetic heat_flare without preStep still spawns popup from backfireHpDamage').toBe(1);
    expect(popupsD[0]!.damage).toBe(350);
  });
});

// ---------------------------------------------------------------------------
// 3. [R68 #3 · P1 · Class 2/3] hitFlash + computeBossVisualRadius + HP Trail
// ---------------------------------------------------------------------------

describe('[R68 #3 · P1 · Class 2/3] Ashencrown P1 furnace-backfire & P2/P3 escort-backlash trigger hitFlashController, update hpTrailMap, and pass computeBossVisualRadius', () => {
  it('wires hitFlashController.trigger, hpTrailMap hold, and computeBossVisualRadius on P1 furnace-backfire (bare-core HP & shield-only)', () => {
    const { s } = mountScene();
    // Use sim radius=34 where computeBossVisualRadius(34)=53 !== 34 to prove visual radius conversion!
    const boss = makeAshencrown({
      id: 68301,
      formIndex: 1,
      x: TURRET_X,
      y: 420,
      radius: 34,
      hp: 6000,
      maxHp: 7200,
      shield: 0,
      maxShield: 288,
      hardness: 0.42,
    });
    s.sim.ashers = [boss];
    s.capturePreStepAsherSnapshots();
    clearFx(s);

    boss.hp = 5424; // 576 bare-core HP drop
    boss.y = 372;

    const triggerSpy = vi.spyOn(s.hitFlashController, 'trigger');
    const capturedEntityRadii: number[] = [];
    const origSpawnBatch = s.damageNumberPool.spawnBatch.bind(s.damageNumberPool);
    const spawnBatchSpy = vi
      .spyOn(s.damageNumberPool, 'spawnBatch')
      .mockImplementation((events, allowBypass) => {
        for (const ev of events) {
          if (ev.entityRadius !== undefined) {
            capturedEntityRadii.push(ev.entityRadius);
          }
        }
        return origSpawnBatch(events, allowBypass);
      });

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
        backfireHpDamage: 576,
        counterplayBreak: true,
      } as SimEvent,
    ]);

    expect(triggerSpy).toHaveBeenCalledWith(String(boss.id), 0.42, false);
    const trail = s.hpTrailMap.get(boss.id);
    expect(trail, 'P1 bare-core furnace backfire sets HP trail').toBeDefined();
    expect(trail!.holdMs).toBe(110);
    expect(trail!.ratio).toBeCloseTo(6000 / 7200, 6);
    expect(capturedEntityRadii).toEqual([computeBossVisualRadius(34)]);
    expect(capturedEntityRadii[0]).toBe(53);

    // Shield-only P1 furnace backfire: triggers hitFlashController, does NOT create HP trail
    triggerSpy.mockClear();
    capturedEntityRadii.length = 0;
    const bossShield = makeAshencrown({
      id: 68302,
      formIndex: 1,
      x: TURRET_X,
      y: 420,
      radius: 34,
      hp: 6000,
      maxHp: 7200,
      shield: 600,
      maxShield: 600,
      hardness: 0.42,
    });
    s.sim.ashers = [bossShield];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    bossShield.shield = 24; // 576 shield drop, 0 HP drop
    bossShield.y = 372;

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1211,
        targetId: bossShield.id,
        kind: bossShield.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossShield.x,
        y: bossShield.y,
        value: 0,
        backfireShieldDamage: 576,
        counterplayBreak: true,
      } as SimEvent,
    ]);

    expect(triggerSpy).toHaveBeenCalledWith(String(bossShield.id), 0.42, false);
    expect(s.hpTrailMap.get(bossShield.id), 'shield-only furnace backfire does not add HP trail').toBeUndefined();
    expect(capturedEntityRadii).toEqual([computeBossVisualRadius(34)]);

    // Zero-damage recoil-only P1 furnace vent (at HP floor): does NOT trigger hitFlashController
    triggerSpy.mockClear();
    const bossFloor = makeAshencrown({
      id: 68303,
      formIndex: 1,
      x: TURRET_X,
      y: 420,
      radius: 34,
      hp: 4681,
      maxHp: 7200,
      shield: 0,
      maxShield: 288,
      hardness: 0.42,
    });
    s.sim.ashers = [bossFloor];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    bossFloor.y = 372; // 48px pushback, 0 shield/HP drop
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1212,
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
    expect(triggerSpy, 'recoil-only zero-damage furnace vent skips hitFlashController.trigger').toHaveBeenCalledTimes(0);

    triggerSpy.mockRestore();
    spawnBatchSpy.mockRestore();
  });

  it('wires hitFlashController.trigger, hpTrailMap hold, and computeBossVisualRadius on P2/P3 escort-backlash', () => {
    const { s } = mountScene();
    const boss = makeAshencrown({
      id: 68311,
      formIndex: 2,
      x: TURRET_X,
      y: 380,
      radius: 34,
      hp: 4600,
      maxHp: 7200,
      shield: 0,
      maxShield: 720,
      hardness: 0.48,
    });
    const escort = makeEscort(68312, { summonerBossId: boss.id });
    s.sim.ashers = [boss, escort];
    s.capturePreStepAsherSnapshots();
    clearFx(s);

    // Escort kill drains 288 bare-core HP from Ashencrown P2
    boss.hp = 4312;
    s.sim.ashers = [boss];

    const triggerSpy = vi.spyOn(s.hitFlashController, 'trigger');
    const capturedEntityRadii: number[] = [];
    const origSpawnBatch = s.damageNumberPool.spawnBatch.bind(s.damageNumberPool);
    const spawnBatchSpy = vi
      .spyOn(s.damageNumberPool, 'spawnBatch')
      .mockImplementation((events, allowBypass) => {
        for (const ev of events) {
          if (ev.entityRadius !== undefined) {
            capturedEntityRadii.push(ev.entityRadius);
          }
        }
        return origSpawnBatch(events, allowBypass);
      });

    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1212,
        targetId: escort.id,
        kind: escort.kind,
        x: escort.x,
        y: escort.y,
        reward: escort.reward,
        isBoss: false,
      } as SimEvent,
    ]);

    expect(triggerSpy).toHaveBeenCalledWith(String(boss.id), 0.48, false);
    const trail = s.hpTrailMap.get(boss.id);
    expect(trail, 'escort backlash HP drop sets HP trail').toBeDefined();
    expect(trail!.holdMs).toBe(110);
    expect(trail!.ratio).toBeCloseTo(4600 / 7200, 6);
    expect(capturedEntityRadii).toEqual([computeBossVisualRadius(34)]);
    expect(capturedEntityRadii[0]).toBe(53);

    // Shield-only escort backlash: triggers hitFlashController + computeBossVisualRadius, does NOT add HP trail
    triggerSpy.mockClear();
    capturedEntityRadii.length = 0;
    const bossShieldEsc = makeAshencrown({
      id: 68313,
      formIndex: 3,
      x: TURRET_X,
      y: 380,
      radius: 34,
      hp: 2000,
      maxHp: 7200,
      shield: 600,
      maxShield: 720,
      hardness: 0.52,
    });
    const escort2 = makeEscort(68314, { summonerBossId: bossShieldEsc.id });
    s.sim.ashers = [bossShieldEsc, escort2];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    bossShieldEsc.shield = 312; // 288 shield drop, 0 HP drop
    s.sim.ashers = [bossShieldEsc];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1213,
        targetId: escort2.id,
        kind: escort2.kind,
        x: escort2.x,
        y: escort2.y,
        reward: escort2.reward,
        isBoss: false,
      } as SimEvent,
    ]);
    expect(triggerSpy).toHaveBeenCalledWith(String(bossShieldEsc.id), 0.52, false);
    expect(s.hpTrailMap.get(bossShieldEsc.id), 'shield-only escort backlash does not add HP trail').toBeUndefined();
    expect(capturedEntityRadii).toEqual([computeBossVisualRadius(34)]);

    triggerSpy.mockRestore();
    spawnBatchSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// 4. [R68 #4 · P1 · Class 3] Canonical Cyan/Amber Tag Hex on Recoil Trail
// ---------------------------------------------------------------------------

describe('[R68 #4 · P1 · Class 3] charge_interrupt recoil trail uses canonical 0x7dd3fc / 0xfbbf24 tag hex across 0%..100% flashIntensity (zero 0%->1% cyan-to-amber snap)', () => {
  it('tags shielded charge_interrupt recoil trails with canonical 0x7dd3fc and renders strictly cyan across all flashIntensity tiers including 0.01 & 0.99', () => {
    const { s } = mountScene();
    const tiers = [0, 0.01, 0.25, 0.5, 0.75, 0.99, 1.0] as const;

    for (const fi of tiers) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: fi > 0,
        flashIntensity: fi,
        reducedMotion: false,
      };
      const boss = makeVeilcaster({
        id: 68400 + Math.round(fi * 100),
        formIndex: 2,
        x: TURRET_X,
        y: 440,
        shield: 400,
        maxShield: 400,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      clearFx(s);

      boss.shield = 280;
      boss.y = 375; // 65px pushback
      boss.telegraphKind = null;

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1220,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 200,
          backfireShieldDamage: 120,
          counterplayBreak: true,
        } as SimEvent,
      ]);

      const trail = s.bossInterruptRecoilTrails.find((t) => t.active && t.bossId === boss.id);
      expect(trail, `fi=${fi}: shielded charge_interrupt spawns recoil trail`).toBeDefined();
      expect(
        trail!.accentHex,
        `fi=${fi}: canonical cyan tag 0x7dd3fc (never intermediate lerped hex)`,
      ).toBe(0x7dd3fc);

      s.worldGfx.clear();
      s.drawBossInterruptRecoilTrails(s.worldGfx, fi > 0, fi, true);
      const fgOps = s.worldGfx.ops.filter(
        (op) => op.op === 'tri' && op.color !== BOSS_RING_BACKING_COLOR,
      );
      expect(fgOps.length, `fi=${fi}: rendered recoil trail foreground tris`).toBeGreaterThan(0);
      for (const op of fgOps) {
        const r = (op.color >> 16) & 0xff;
        const b = op.color & 0xff;
        expect(
          b,
          `fi=${fi}: shielded recoil trail color 0x${op.color.toString(16)} must stay cyan (B > R), never snap to amber`,
        ).toBeGreaterThan(r);
      }
    }
  });

  it('tags unshielded charge_interrupt recoil trails with canonical 0xfbbf24 and renders strictly amber across all flashIntensity tiers', () => {
    const { s } = mountScene();
    const tiers = [0, 0.01, 0.5, 0.99, 1.0] as const;

    for (const fi of tiers) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: fi > 0,
        flashIntensity: fi,
        reducedMotion: false,
      };
      const boss = makeAshencrown({
        id: 68450 + Math.round(fi * 100),
        formIndex: 2,
        x: TURRET_X,
        y: 440,
        shield: 0,
        maxShield: 720,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      clearFx(s);

      boss.y = 385; // 55px pushback
      boss.telegraphKind = null;

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1225,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 400,
          backfireHpDamage: 252,
          counterplayBreak: true,
        } as SimEvent,
      ]);

      const trail = s.bossInterruptRecoilTrails.find((t) => t.active && t.bossId === boss.id);
      expect(trail, `fi=${fi}: unshielded charge_interrupt spawns recoil trail`).toBeDefined();
      expect(trail!.accentHex, `fi=${fi}: canonical amber tag 0xfbbf24`).toBe(0xfbbf24);

      s.worldGfx.clear();
      s.drawBossInterruptRecoilTrails(s.worldGfx, fi > 0, fi, true);
      const fgOps = s.worldGfx.ops.filter(
        (op) => op.op === 'tri' && op.color !== BOSS_RING_BACKING_COLOR,
      );
      expect(fgOps.length).toBeGreaterThan(0);
      for (const op of fgOps) {
        const r = (op.color >> 16) & 0xff;
        const b = op.color & 0xff;
        expect(r, `fi=${fi}: unshielded recoil trail stays amber (R > B)`).toBeGreaterThan(b);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 5. [R68 #5 · P2 · Class 3] ranged_barrage Telegraph Strict 2-Pass
// ---------------------------------------------------------------------------

describe('[R68 #5 · P2 · Class 3] ranged_barrage telegraph draws ALL dark backings (sightline beams + lock-on crossbars) strictly BEFORE ALL bright foregrounds', () => {
  it('emits zero dark backings after any bright sightline/crossbar foreground across Veilcaster (3-bolt) & Ashencrown (4-bolt) x Flash 0/0.5/1 x mid-road/wall-pinned', () => {
    const { s } = mountScene();
    const cases = [
      {
        label: 'Veilcaster P2 mid-road',
        boss: () =>
          makeVeilcaster({
            id: 68501,
            formIndex: 2,
            x: TURRET_X,
            y: 350,
            shield: 0,
            maxShield: 0,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: 25,
            telegraphTotalTicks: 50,
          }),
        expectedBeams: 3,
      },
      {
        label: 'Ashencrown P2 mid-road',
        boss: () =>
          makeAshencrown({
            id: 68502,
            formIndex: 2,
            x: TURRET_X,
            y: 360,
            shield: 0,
            maxShield: 720,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: 20,
            telegraphTotalTicks: 50,
          }),
        expectedBeams: 4,
      },
      {
        label: 'Ashencrown P2 wall-pinned',
        boss: () =>
          makeAshencrown({
            id: 68503,
            formIndex: 2,
            x: TURRET_X,
            y: DEFENSE_LINE_Y - 12,
            shield: 0,
            maxShield: 720,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: 15,
            telegraphTotalTicks: 50,
          }),
        expectedBeams: 4,
      },
    ] as const;

    for (const tc of cases) {
      for (const fi of [0, 0.5, 1.0] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
          reducedMotion: false,
        };
        const boss = tc.boss();
        s.sim.ashers = [boss];
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount, `${tc.label} fi=${fi}: zero strokePath`).toBe(0);

        // Locate sightline beam dark backings (0x0b0e14 reaching near defenseLineY)
        const beamBackIndices: number[] = [];
        for (let i = 0; i < s.worldGfx.ops.length; i += 1) {
          const o = s.worldGfx.ops[i]!;
          if (o.op !== 'tri') continue;
          const maxY = Math.max(o.y!, o.y1!, o.y2!);
          if (o.color === 0x0b0e14 && maxY >= DEFENSE_LINE_Y - 6) {
            beamBackIndices.push(i);
          }
        }
        expect(
          beamBackIndices.length,
          `${tc.label} fi=${fi}: ${tc.expectedBeams} sightline beam backings = ${tc.expectedBeams * 2} tris`,
        ).toBe(tc.expectedBeams * 2);

        const barrageStartIdx = beamBackIndices[0]!;
        // Collect all barrage sightline + crossbar ops starting at barrageStartIdx (up to the end of the barrage block,
        // before any interrupt prow gauge arc which sits near cy+r rather than extending to defenseLineY).
        const darkIndices: number[] = [];
        const brightIndices: number[] = [];
        let crossBackCount = 0;
        let beamFgCount = 0;
        let crossFgCount = 0;

        for (let i = barrageStartIdx; i < s.worldGfx.ops.length; i += 1) {
          const o = s.worldGfx.ops[i]!;
          if (o.op !== 'tri') continue;
          const minY = Math.min(o.y!, o.y1!, o.y2!);
          const maxY = Math.max(o.y!, o.y1!, o.y2!);
          expect(
            maxY,
            `${tc.label} fi=${fi}: zero bleed past defenseLineY`,
          ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);

          // Restrict strictly to ops belonging to the barrage sightlines/crossbars touching near defenseLineY
          if (maxY < DEFENSE_LINE_Y - 6) {
            continue;
          }
          if (o.color === 0x0b0e14) {
            darkIndices.push(i);
          } else if (o.color === BOSS_RING_BACKING_COLOR && minY >= DEFENSE_LINE_Y - 16) {
            darkIndices.push(i);
            crossBackCount += 1;
          } else if (o.color !== BOSS_RING_BACKING_COLOR && o.color !== 0x0b0e14) {
            // Distinguish bright sightline beams (tall, minY < DEFENSE_LINE_Y - 18) vs bright crossbars (near defenseLineY)
            if (minY < DEFENSE_LINE_Y - 18) {
              brightIndices.push(i);
              beamFgCount += 1;
            } else if (minY >= DEFENSE_LINE_Y - 16) {
              brightIndices.push(i);
              crossFgCount += 1;
            }
          }
        }

        expect(crossBackCount, `${tc.label} fi=${fi}: crossbar dark backings present`).toBeGreaterThanOrEqual(
          tc.expectedBeams * 4,
        );
        expect(beamFgCount, `${tc.label} fi=${fi}: sightline beam foregrounds present`).toBe(
          tc.expectedBeams * 2,
        );
        expect(crossFgCount, `${tc.label} fi=${fi}: crossbar foregrounds present`).toBe(
          tc.expectedBeams * 4,
        );

        const lastDarkIdx = Math.max(...darkIndices);
        const firstBrightIdx = Math.min(...brightIndices);
        expect(
          lastDarkIdx,
          `${tc.label} fi=${fi}: ALL dark backings (beams + crossbars) MUST emit strictly BEFORE ALL bright foregrounds (lastDark=${lastDarkIdx} < firstBright=${firstBrightIdx})`,
        ).toBeLessThan(firstBrightIdx);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 6. [@tide-core R122-2 · P1] Boss 6-Shard priority=3 & Single Pre-Counted knownActiveCombat
// ---------------------------------------------------------------------------

describe('[@tide-core R122-2 · P1] Ashencrown P1 furnace-backfire & P2/P3 escort-backlash 6-shard bursts use priority=3 and single pre-counted knownActiveCombat', () => {
  function saturatePoolWithRoutineSparks(s: SceneInternals): void {
    for (const p of s.particles) {
      p.active = false;
    }
    s.particleCursor = 0;
    for (let i = 0; i < COMBAT_PARTICLE_HARD_CAP; i += 1) {
      s.spawnParticle(
        100 + (i % 10),
        120 + Math.floor(i / 10),
        12,
        -18,
        2.0,
        0xfef08a,
        600,
        'spark',
        false,
        false,
        0,
        1,
        i,
      );
      const slot = s.particles[i];
      if (slot) {
        slot.elapsedMs = 100 + i;
      }
    }
    expect(s.countActiveCombatParticles()).toBe(COMBAT_PARTICLE_HARD_CAP);
  }

  function floodRoutinePriority1Sparks(s: SceneInternals, count: number): void {
    let activeCombat = s.countActiveCombatParticles();
    for (let i = 0; i < count; i += 1) {
      s.spawnParticle(
        180 + (i % 12),
        220,
        8,
        16,
        1.8,
        0xfef08a,
        400,
        'spark',
        false,
        false,
        0,
        1,
        activeCombat,
      );
      activeCombat = s.countActiveCombatParticles();
    }
  }

  it('hoists countActiveCombatParticles to <=1 call per 6-shard burst and tags all 6 shards priority=3 surviving an 80-particle routine-spark pool', () => {
    const { s } = mountScene();

    // --- 6A: Ashencrown P1 cease-fire furnace-backfire 6-shard burst (heat_flare) ---
    const bossP1 = makeAshencrown({
      id: 68601,
      formIndex: 1,
      x: TURRET_X,
      y: 420,
      hp: 6000,
      maxHp: 7200,
      shield: 0,
      maxShield: 288,
      telegraphKind: 'heat_flare',
    });
    s.sim.ashers = [bossP1];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    bossP1.hp = 5424;
    bossP1.y = 372;
    bossP1.telegraphKind = null;

    saturatePoolWithRoutineSparks(s);

    const countSpy = vi.spyOn(s, 'countActiveCombatParticles');
    const origSpawn = s.spawnParticle.bind(s);
    const shardCallsP1: Array<{
      priority: CombatParticlePriority | undefined;
      knownActiveCombat: number | undefined;
      internalCountCalls: number;
    }> = [];
    const spawnSpy = vi
      .spyOn(s, 'spawnParticle')
      .mockImplementation(
        (
          x,
          y,
          vx,
          vy,
          size,
          color,
          lifeMs,
          kind,
          clipToHighway,
          bright,
          renderColorHint,
          priority,
          knownActiveCombat,
        ) => {
          const before = countSpy.mock.calls.length;
          const ok = origSpawn(
            x,
            y,
            vx,
            vy,
            size,
            color,
            lifeMs,
            kind,
            clipToHighway,
            bright,
            renderColorHint,
            priority,
            knownActiveCombat,
          );
          const after = countSpy.mock.calls.length;
          if (kind === 'shard') {
            shardCallsP1.push({
              priority,
              knownActiveCombat,
              internalCountCalls: after - before,
            });
          }
          return ok;
        },
      );

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1230,
        targetId: bossP1.id,
        kind: bossP1.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: bossP1.x,
        y: bossP1.y,
        value: 0,
        backfireHpDamage: 576,
        counterplayBreak: true,
      } as SimEvent,
    ]);

    // 1 call for 8-spark coolant backwash burst + 1 call for 6-shard furnace backfire burst (never 1 + 6 = 7)
    expect(
      countSpy.mock.calls.length,
      'P1 heat_flare furnace backfire must pre-count once per burst (<=2 total across backwash + furnace bursts, not 7)',
    ).toBeLessThanOrEqual(2);
    expect(shardCallsP1.length, 'P1 furnace backfire spawns exactly 6 shards').toBe(6);
    for (const c of shardCallsP1) {
      expect(c.priority, 'P1 furnace backfire shard tagged priority=3').toBe(3);
      expect(
        typeof c.knownActiveCombat === 'number' && Number.isFinite(c.knownActiveCombat),
        'P1 furnace backfire shard receives pre-counted knownActiveCombat',
      ).toBe(true);
      expect(c.internalCountCalls, 'spawnParticle never recounts per shard').toBe(0);
    }

    spawnSpy.mockRestore();
    countSpy.mockRestore();

    const p1Shards = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && p.x === bossP1.x && p.y === bossP1.y,
    );
    expect(p1Shards.length, 'all 6 P1 furnace backfire shards enter saturated 80-slot pool').toBe(6);
    expect(p1Shards.every((p) => p.priority === 3)).toBe(true);
    expect(s.countActiveCombatParticles()).toBeLessThanOrEqual(COMBAT_PARTICLE_HARD_CAP);

    // Flood pool with 80 routine priority=1 sparks -> all 6 priority=3 furnace shards must survive!
    floodRoutinePriority1Sparks(s, COMBAT_PARTICLE_HARD_CAP);
    const p1ShardsAfterFlood = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && p.x === bossP1.x && p.y === bossP1.y && p.priority === 3,
    );
    expect(
      p1ShardsAfterFlood.length,
      'all 6 priority=3 P1 furnace backfire shards survive subsequent routine priority=1 spark flood',
    ).toBe(6);

    // --- 6B: Ashencrown P2 escort-backlash 6-shard burst via consumeSimEvents ---
    const bossP2 = makeAshencrown({
      id: 68602,
      formIndex: 2,
      x: TURRET_X,
      y: 380,
      hp: 4600,
      maxHp: 7200,
      shield: 0,
      maxShield: 720,
    });
    const escortP2 = makeEscort(68603, { summonerBossId: bossP2.id });
    s.sim.ashers = [bossP2, escortP2];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    bossP2.hp = 4312;
    s.sim.ashers = [bossP2];

    saturatePoolWithRoutineSparks(s);

    const countSpyP2 = vi.spyOn(s, 'countActiveCombatParticles');
    const shardCallsP2: Array<{
      priority: CombatParticlePriority | undefined;
      knownActiveCombat: number | undefined;
      internalCountCalls: number;
    }> = [];
    const spawnSpyP2 = vi
      .spyOn(s, 'spawnParticle')
      .mockImplementation(
        (
          x,
          y,
          vx,
          vy,
          size,
          color,
          lifeMs,
          kind,
          clipToHighway,
          bright,
          renderColorHint,
          priority,
          knownActiveCombat,
        ) => {
          const before = countSpyP2.mock.calls.length;
          const ok = origSpawn(
            x,
            y,
            vx,
            vy,
            size,
            color,
            lifeMs,
            kind,
            clipToHighway,
            bright,
            renderColorHint,
            priority,
            knownActiveCombat,
          );
          const after = countSpyP2.mock.calls.length;
          if (kind === 'shard' && x === bossP2.x && y === bossP2.y) {
            shardCallsP2.push({
              priority,
              knownActiveCombat,
              internalCountCalls: after - before,
            });
          }
          return ok;
        },
      );

    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1231,
        targetId: escortP2.id,
        kind: escortP2.kind,
        x: escortP2.x,
        y: escortP2.y,
        reward: escortP2.reward,
        isBoss: false,
      } as SimEvent,
    ]);

    // 1 call for escort emitKillShatter + 1 call for applyAshencrownEscortBacklashFx (never 1 + 6 = 7)
    expect(
      countSpyP2.mock.calls.length,
      'P2 escort backlash via consumeSimEvents must pre-count once per burst (<=2 total, not 7)',
    ).toBeLessThanOrEqual(2);
    expect(shardCallsP2.length, 'P2 escort backlash spawns exactly 6 shards at Boss position').toBe(6);
    for (const c of shardCallsP2) {
      expect(c.priority, 'P2 escort backlash shard tagged priority=3').toBe(3);
      expect(
        typeof c.knownActiveCombat === 'number' && Number.isFinite(c.knownActiveCombat),
        'P2 escort backlash shard receives pre-counted knownActiveCombat',
      ).toBe(true);
      expect(c.internalCountCalls, 'spawnParticle never recounts per escort-backlash shard').toBe(0);
    }

    spawnSpyP2.mockRestore();
    countSpyP2.mockRestore();

    const p2Shards = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && p.x === bossP2.x && p.y === bossP2.y,
    );
    expect(p2Shards.length, 'all 6 P2 escort backlash shards enter saturated 80-slot pool').toBe(6);
    expect(p2Shards.every((p) => p.priority === 3)).toBe(true);
    expect(s.countActiveCombatParticles()).toBeLessThanOrEqual(COMBAT_PARTICLE_HARD_CAP);

    floodRoutinePriority1Sparks(s, COMBAT_PARTICLE_HARD_CAP);
    const p2ShardsAfterFlood = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && p.x === bossP2.x && p.y === bossP2.y && p.priority === 3,
    );
    expect(
      p2ShardsAfterFlood.length,
      'all 6 priority=3 P2 escort backlash shards survive subsequent routine priority=1 spark flood',
    ).toBe(6);

    // --- 6C: Direct isolated P3 applyAshencrownEscortBacklashFx call proves exact 1 countActiveCombatParticles call ---
    const bossP3 = makeAshencrown({
      id: 68604,
      formIndex: 3,
      x: TURRET_X,
      y: 360,
      hp: 2000,
      maxHp: 7200,
      shield: 400,
      maxShield: 720,
    });
    s.sim.ashers = [bossP3];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    bossP3.shield = 112;

    saturatePoolWithRoutineSparks(s);

    const countSpyP3 = vi.spyOn(s, 'countActiveCombatParticles');
    s.applyAshencrownEscortBacklashFx(bossP3.id, [], 1, false);
    expect(
      countSpyP3.mock.calls.length,
      'direct applyAshencrownEscortBacklashFx calls countActiveCombatParticles at most 1 time (not 6)',
    ).toBe(1);
    countSpyP3.mockRestore();

    const p3Shards = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && p.x === bossP3.x && p.y === bossP3.y,
    );
    expect(p3Shards.length).toBe(6);
    expect(p3Shards.every((p) => p.priority === 3)).toBe(true);
    expect(s.countActiveCombatParticles()).toBeLessThanOrEqual(COMBAT_PARTICLE_HARD_CAP);
  });
});

// ---------------------------------------------------------------------------
// 7. [DiffReview_89N1 · P2] syncBossDeathFxA11yScratch Finite Sanitization
// ---------------------------------------------------------------------------

describe('[DiffReview_89N1 · P2] syncBossDeathFxA11yScratch fails closed to 0 on non-finite flashIntensity & shakeIntensity', () => {
  it('sanitizes +Infinity, NaN, and -Infinity to 0 while clamping finite intensities to [0, 1] and honoring reducedMotion', () => {
    const { s } = mountScene();
    const nonFiniteValues = [
      Number.POSITIVE_INFINITY,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
    ] as const;

    let scratchRef: AccessibilitySettings | null = null;
    for (const badVal of nonFiniteValues) {
      const out = s.syncBossDeathFxA11yScratch({
        shakeEnabled: true,
        shakeIntensity: badVal,
        flashEnabled: true,
        flashIntensity: badVal,
      });
      if (scratchRef === null) {
        scratchRef = out;
      } else {
        expect(out, 'zero-GC scratch object reused across calls').toBe(scratchRef);
      }
      expect(
        out.shakeIntensity,
        `shakeIntensity=${String(badVal)} must fail closed to 0`,
      ).toBe(0);
      expect(
        out.flashIntensity,
        `flashIntensity=${String(badVal)} must fail closed to 0`,
      ).toBe(0);
    }

    // Finite out-of-range values clamp cleanly to [0, 1], valid values pass through
    const clampedHi = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: 1.75,
      flashEnabled: true,
      flashIntensity: 2.5,
    });
    expect(clampedHi.shakeIntensity).toBe(1);
    expect(clampedHi.flashIntensity).toBe(1);

    const clampedLo = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: -0.4,
      flashEnabled: true,
      flashIntensity: -0.9,
    });
    expect(clampedLo.shakeIntensity).toBe(0);
    expect(clampedLo.flashIntensity).toBe(0);

    const mid = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: 0.35,
      flashEnabled: true,
      flashIntensity: 0.65,
    });
    expect(mid.shakeEnabled).toBe(true);
    expect(mid.shakeIntensity).toBeCloseTo(0.35, 10);
    expect(mid.flashEnabled).toBe(true);
    expect(mid.flashIntensity).toBeCloseTo(0.65, 10);

    // reducedMotion suppresses both channels even when source intensities are finite or +Infinity
    s.accessibility = { ...s.accessibility, reducedMotion: true };
    const rmOut = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: Number.POSITIVE_INFINITY,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(rmOut.shakeEnabled).toBe(false);
    expect(rmOut.shakeIntensity).toBe(0);
    expect(rmOut.flashEnabled).toBe(false);
    expect(rmOut.flashIntensity).toBe(0);
  });
});
