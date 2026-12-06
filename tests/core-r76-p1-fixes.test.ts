import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import type {
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
  AshlingShieldShatterVariant,
} from '../src/render/ashlingVisuals.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { DamageNumberPool } from '../src/render/damageNumbers.ts';
import {
  HORDE_BRIGHT_COOLDOWN_MS,
  HordeSpecialFxController,
} from '../src/render/hordeSpecialFx.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  type PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import {
  DEFAULT_ASHER_SPEC,
  TURRET_X,
  createSimState,
  isTurretHeatFlareVentReady,
  makeTidebringerSpec,
  spawnAsherFromSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimState,
  type VacuumSlipstreamLane,
} from '../src/sim/index.ts';

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const { MockSceneBase, RecordingGraphics } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
    public listenerCount(event?: string): number {
      if (event !== undefined) {
        return this.map.get(event)?.size ?? 0;
      }
      let sum = 0;
      for (const set of this.map.values()) {
        sum += set.size;
      }
      return sum;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class RecordingGraphics {
    public curFillColor = 0;
    public curFillAlpha = 1;
    public curLineWidth = 1;
    public curLineColor = 0;
    public curLineAlpha = 1;
    public seq = 0;
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public triangles: RecordedTri[] = [];
    public rects: RecordedRect[] = [];

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.seq = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.triangles.length = 0;
      this.rects.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.curLineWidth = width;
      this.curLineColor = color;
      this.curLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.rects.push({
        order: this.seq++,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.triangles.push({
        order: this.seq++,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
      },
    };
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new RecordingGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      listenerCount: () => this.inputEmitter.listenerCount(),
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase, RecordingGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type RecordingGfx = InstanceType<typeof RecordingGraphics>;

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  worldGfx: RecordingGfx;
  fxGfx: RecordingGfx;
  hudGfx: RecordingGfx;
  hordeSpecialFx: HordeSpecialFxController;
  ashlingShatterPool: AshlingShieldShatterPool;
  ashlingAuraCollapsePool: AshlingAuraCollapsePool;
  damageNumberPool: DamageNumberPool;
  damageNumberRenderer: PhaserDamageNumberRenderer;
  expansionBrightCooldownMs: number;
  externalExpansionBrightLockMs: number;
  vacuumLaneBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  sceneBrightOpenedThisFrame: boolean;
  frameDamageNumberStrobeDtMs: number;
  lastBossBarTelegraphTagCode: number;
  heatFlareHudTagHoldCode: number;
  heatFlareHudTagHoldMs: number;
  heatFlareHudTagBossId: number;
  bossBarHpLabel: { text: string; style: Record<string, unknown> };
  bossPresentation: {
    update: (
      input: {
        tide: number;
        tideTick: number;
        pendingSpawns: readonly unknown[];
        activeBoss: Asher | null;
        visualTimeMs: number;
      },
      dtMs: number,
      a11y: AccessibilitySettings,
    ) => void;
    reset: () => void;
  };
  create: () => void;
  startNewRun: (seed?: number) => void;
  capturePreStepAsherSnapshots: () => void;
  triggerAshlingShieldShatter: (
    x: number,
    y: number,
    radius: number,
    variant: AshlingShieldShatterVariant,
  ) => void;
  acquireExpansionBright: (poolCooldownMs: number, tick: number, ownerBit: number) => boolean;
  syncVacuumLaneBrightStates: (lanes: readonly VacuumSlipstreamLane[] | undefined) => number;
  isVacuumLaneBright: (laneId: number) => boolean;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  drawBossHudAndWarning: (g: unknown) => void;
  resetTransientWorldFxPools: () => void;
  events: { emit: (event: string) => void; listenerCount: (ev?: string) => number };
  input: { listenerCount: () => number };
  canvasListeners: Map<string, Set<unknown>>;
}

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 76001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  try {
    scene.startNewRun(seed);
    scene.sim.phase = 'combat';
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  } catch (err) {
    try {
      scene.events.emit('shutdown');
    } catch {
      // isolate teardown failure so setup error propagates
    }
    throw err;
  }
  activeScenes.push(scene);
  return scene;
}

function shutdownTestScene(scene: SceneProbe): void {
  const idx = activeScenes.indexOf(scene);
  if (idx !== -1) {
    activeScenes.splice(idx, 1);
  }
  scene.events.emit('shutdown');
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      sc.events.emit('shutdown');
    } catch {
      // isolate teardown failure so remaining scenes still shut down
    }
  }
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeEmptyCombatState(seed: number, turretId: TurretId, totalTides = 20): SimState {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
  const state = createSimState(seed, { ...opts, totalTides });
  state.phase = 'combat';
  state.ashers.length = 0;
  state.projectiles.length = 0;
  state.burnZones.length = 0;
  state.tideState.pendingSpawns.length = 0;
  state.tideState.bossWarningTicksLeft = 0;
  state.tideState.bossWarningName = '';
  return state;
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 100,
    kind: 'ash-crawler',
    name: 'Ash Crawler',
    archetype: 'crawler',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 0,
    radius: DEFAULT_ASHER_SPEC.radius,
    hp: DEFAULT_ASHER_SPEC.maxHp,
    maxHp: DEFAULT_ASHER_SPEC.maxHp,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    baseHardness: 0,
    kbResist: 0,
    speed: 0,
    contactDamage: 0,
    reward: 1,
    hitFlashMs: 0,
    isBoss: false,
    formIndex: 1,
    phaseTransitionTicks: 0,
    ...overrides,
  };
}

function makeHeatFlareBoss(
  state: SimState,
  bossKind: 'tidebringer-ironspine' | 'tidebringer-breachfang',
  tide: number,
  telegraphTicksLeft: number,
  x = TURRET_X,
  y = 280,
): Asher {
  const spec = makeTidebringerSpec(TIDEBRINGER_BY_ID[bossKind]!, tide);
  const boss = spawnAsherFromSpec(state, spec, x, [], y);
  boss.formIndex = 2;
  boss.hp = Math.floor(spec.maxHp * 0.5);
  boss.shield = 0;
  boss.speed = 0;
  boss.vy = 0;
  boss.entranceComplete = true;
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.pressureCooldownTicks = 999;
  boss.summonCooldownTicks = 999;
  boss.telegraphKind = 'heat_flare';
  boss.telegraphTicksLeft = telegraphTicksLeft;
  boss.telegraphTotalTicks = 54;
  return boss;
}

function makeTerminalProjectile(id: number, overrides: Partial<Projectile> = {}): Projectile {
  return {
    id,
    weaponId: 'ridgebreaker',
    x: TURRET_X,
    y: 390,
    prevX: TURRET_X,
    prevY: 390,
    vx: 0,
    vy: -6000,
    radius: 6,
    damage: 500,
    baseDamage: 500,
    isCrit: false,
    pierceLeft: 1,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 0,
    knockback: 0,
    ...overrides,
  };
}

function maxCountInClosed1000msWindow(timesMs: readonly number[]): number {
  let maxCount = 0;
  for (let i = 0; i < timesMs.length; i += 1) {
    const start = timesMs[i]!;
    let count = 0;
    for (let j = i; j < timesMs.length; j += 1) {
      if (timesMs[j]! - start <= 1000 + 1e-6) {
        count += 1;
      }
    }
    if (count > maxCount) {
      maxCount = count;
    }
  }
  return maxCount;
}

function isCoolCyan(hex: number): boolean {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return b >= 200 && g >= 160 && b - r >= 65;
}

function isCoralDanger(hex: number): boolean {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return r === 255 && g >= 148 && g <= 180 && b >= 148 && b <= 190;
}

describe('R76 P1 Core & Cross-Channel Fixes (R76-D1, R76-D2, R76-D3)', () => {
  // =========================================================================
  // 1. R76-D1 — ceaseFireTicks vs #79B heat >= 0
  // =========================================================================
  describe('R76-D1: ceaseFireTicks preserved when heat reaches 0 mid-fireCooldown', () => {
    it('1A. all 6 real turrets at Tier 0 firing 1 shot from heat=0 maintain zero drop gap in isTurretHeatFlareVentReady from tick 7 through fireCooldown<=eps', () => {
      for (const turretDef of TURRETS) {
        const state = makeEmptyCombatState(76100 + TURRETS.indexOf(turretDef), turretDef.id);
        state.turret.throttleTier = 0;
        state.turret.heat = 0;

        // Fire 1 real shot from heat=0 at Tier 0
        stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: true });
        expect(state.turret.shotsFired, `${turretDef.id}: fired 1 shot`).toBe(1);
        expect(state.turret.fireCooldown, `${turretDef.id}: fireCooldown > 0`).toBeGreaterThan(0);

        let sawZeroHeatWhileCooldownActive = false;
        let droppedAfterTick7 = false;
        let ticksAfterShot = 0;
        for (let t = 1; t <= 120; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
          ticksAfterShot = t;
          const cdActive = state.turret.fireCooldown > 1e-9;
          if (cdActive && state.turret.heat === 0) {
            sawZeroHeatWhileCooldownActive = true;
          }
          if (t >= 7) {
            if (!isTurretHeatFlareVentReady(state.turret)) {
              droppedAfterTick7 = true;
              break;
            }
          }
          if (!cdActive) {
            break;
          }
        }
        expect(
          droppedAfterTick7,
          `${turretDef.id} T0: ZERO drop gap in isTurretHeatFlareVentReady after tick 7 (failed at t=${ticksAfterShot}, heat=${state.turret.heat}, cd=${state.turret.fireCooldown}, cease=${state.turret.ceaseFireTicks})`,
        ).toBe(false);
        expect(
          sawZeroHeatWhileCooldownActive,
          `${turretDef.id} T0: actually reached heat=0 while fireCooldown>0 (validates dead-gap coverage)`,
        ).toBe(true);
      }
    });

    it('1B. live cinderlob Tier 0 firing 1 shot from heat=0 deflects heat_flare at t=40 (counterplayBreak=true, heatAfter=0)', () => {
      const state = makeEmptyCombatState(76111, 'cinderlob');
      state.tide = 15;
      state.turret.throttleTier = 0;
      state.turret.heat = 0;
      // Telegraph lasts 41 ticks: tick 1 fires shot, ticks 2..41 = 40 cease-fire ticks -> triggers on tick 41
      makeHeatFlareBoss(state, 'tidebringer-breachfang', 15, 41);

      stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: true });
      expect(state.turret.shotsFired).toBe(1);

      let triggerEv: Extract<SimEvent, { type: 'boss_ability' }> | undefined;
      for (let t = 1; t <= 40; t += 1) {
        const events = stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
        if (t === 39) {
          expect(state.turret.heat, 'cinderlob T0 reached heat=0 before t=40').toBe(0);
          expect(state.turret.fireCooldown, 'cinderlob T0 still mid-fireCooldown at t=40').toBeGreaterThan(1e-9);
          expect(isTurretHeatFlareVentReady(state.turret), 'vent-ready at t=39 despite heat=0').toBe(true);
        }
        for (const ev of events) {
          if (ev.type === 'boss_ability' && ev.abilityKind === 'heat_flare' && ev.phase === 'trigger') {
            triggerEv = ev;
          }
        }
      }

      expect(triggerEv, 'heat_flare trigger fired at t=40').toBeDefined();
      expect(triggerEv!.counterplayBreak).toBe(true);
      expect(triggerEv!.value).toBe(0);
      expect(state.turret.heat).toBe(0);
    });

    it('1C. #05 kill_heat_vent at Tier 1 cooling heat->0 mid-fireCooldown preserves ceaseFireTicks and deflects heat_flare', () => {
      const state = makeEmptyCombatState(76112, 'cinderlob');
      state.tide = 15;
      state.turret.throttleTier = 1;
      state.turret.shotsFired = 1;
      state.turret.heat = 10;
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0.7;
      state.turret.ceaseFireTicks = 6;
      state.turret.spec = { ...state.turret.spec, coolRate: 0 };
      state.killHeatRefund = 25; // #05 kill_heat_vent
      const boss = makeHeatFlareBoss(state, 'tidebringer-breachfang', 15, 1, TURRET_X + 120, 220);
      const crawler = makeAsher({
        id: state.nextEntityId++,
        x: TURRET_X,
        y: 360,
        hp: 5,
        maxHp: 5,
      });
      state.ashers.push(crawler);
      state.projectiles.push(
        makeTerminalProjectile(state.nextEntityId++, {
          x: TURRET_X,
          y: 390,
          prevX: TURRET_X,
          prevY: 390,
          vy: -6000,
        }),
      );

      const events = stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
      expect(crawler.hp).toBeLessThanOrEqual(0);
      expect(boss.telegraphKind).toBeNull();
      const triggerEv = events.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(triggerEv).toBeDefined();
      expect(triggerEv!.counterplayBreak).toBe(true);
      expect(triggerEv!.value).toBe(0);
      expect(state.turret.heat).toBe(0);
      expect(state.turret.ceaseFireTicks).toBe(7);
      expect(isTurretHeatFlareVentReady(state.turret)).toBe(true);
    });

    it('1D. twin same-tick heat_flare bosses both deflect (counterplayBreak=true, heatAfter=0) when 1st boss vents heat->0 mid-fireCooldown', () => {
      const state = makeEmptyCombatState(76113, 'cinderlob');
      state.tide = 15;
      state.turret.shotsFired = 1;
      state.turret.heat = 10; // 1st boss vents -12 -> heat hits 0
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0.8;
      state.turret.ceaseFireTicks = 10;
      state.turret.spec = { ...state.turret.spec, coolRate: 0 };

      makeHeatFlareBoss(state, 'tidebringer-ironspine', 5, 1, TURRET_X - 70, 260);
      makeHeatFlareBoss(state, 'tidebringer-breachfang', 15, 1, TURRET_X + 70, 260);

      const events = stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
      const triggers = events.filter(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(triggers).toHaveLength(2);
      expect(triggers[0]!.counterplayBreak).toBe(true);
      expect(triggers[0]!.value).toBe(0);
      expect(triggers[1]!.counterplayBreak).toBe(true);
      expect(triggers[1]!.value).toBe(0);
      expect(state.turret.heat).toBe(0);
      expect(state.turret.ceaseFireTicks).toBe(11);
    });
  });

  // =========================================================================
  // 2. R76-D2 — Cross-pool 340ms bright lockstep
  // =========================================================================
  describe('R76-D2: bidirectional 340ms cross-pool bright lockstep', () => {
    it('2A. forward gaps: 35O shield shatter, bulwark aura collapse, and KillEvent.nearDeathHeat volatile detonation notify damageNumberRenderer(340) on same frame and block same-frame DN bright burst', () => {
      const s = createTestScene(76201);
      try {
        const notifySpy = vi.spyOn(s.damageNumberRenderer, 'notifyExternalBrightBurst');

        // 1) 35O Ashling shield shatter
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.ashlingShatterPool.reset();
        s.ashlingAuraCollapsePool.reset();
        s.sceneBrightOpenedThisFrame = false;
        s.triggerAshlingShieldShatter(TURRET_X, 340, 20, 'aegis');
        expect(s.sceneBrightOpenedThisFrame, 'shield shatter sets sceneBrightOpenedThisFrame').toBe(true);
        s.damageNumberPool.spawn({
          x: TURRET_X,
          y: 340,
          damage: 240,
          isCrit: true,
          armorMitigated: false,
          targetId: 'shatter-1',
        });
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(false);

        // Immediate throttled shatter repeat MUST NOT re-fire sceneBrightOpenedThisFrame
        notifySpy.mockClear();
        s.sceneBrightOpenedThisFrame = false;
        s.triggerAshlingShieldShatter(TURRET_X + 20, 340, 20, 'aegis');
        expect(s.sceneBrightOpenedThisFrame, 'throttled shield shatter does not set flag').toBe(false);

        // 2) Bulwark aura collapse via KillEvent (isolate from kill impactRing/spark bright!)
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.damageNumberPool.clear();
        s.ashlingShatterPool.reset();
        s.ashlingAuraCollapsePool.reset();
        s.hitImpactRingBrightCooldownMs = 340;
        s.sparkBrightCooldownMs = 340;
        s.sceneBrightOpenedThisFrame = false;
        const warder = makeAsher({
          id: 9101,
          kind: 'ash-warder',
          x: TURRET_X,
          y: 360,
          radius: 18,
          hp: 50,
          maxHp: 50,
          bulwarkAura: { radius: 110, damageReduction: 0.25 },
        });
        s.sim.ashers = [warder];
        s.capturePreStepAsherSnapshots();
        s.sim.ashers = [];
        s.consumeSimEvents([
          {
            type: 'kill',
            tick: s.sim.tick,
            targetId: warder.id,
            kind: 'ash-warder',
            x: warder.x,
            y: warder.y,
            radius: warder.radius,
            angle: -Math.PI / 2,
            overkillDamage: 0,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 4,
          },
        ]);
        expect(s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs()).toBeGreaterThan(0);
        expect(s.sceneBrightOpenedThisFrame, 'bulwark aura collapse sets sceneBrightOpenedThisFrame').toBe(true);
        s.damageNumberPool.spawn({
          x: TURRET_X,
          y: 360,
          damage: 300,
          isCrit: true,
          armorMitigated: false,
          targetId: 'aura-1',
        });
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(false);

        // Throttled bulwark aura collapse repeat MUST NOT re-fire sceneBrightOpenedThisFrame
        s.hitImpactRingBrightCooldownMs = 340;
        s.sparkBrightCooldownMs = 340;
        s.sceneBrightOpenedThisFrame = false;
        const warder2 = makeAsher({
          id: 9105,
          kind: 'ash-warder',
          x: TURRET_X + 24,
          y: 360,
          radius: 18,
          hp: 50,
          maxHp: 50,
          bulwarkAura: { radius: 110, damageReduction: 0.25 },
        });
        s.sim.ashers = [warder2];
        s.capturePreStepAsherSnapshots();
        s.sim.ashers = [];
        s.consumeSimEvents([
          {
            type: 'kill',
            tick: s.sim.tick,
            targetId: warder2.id,
            kind: 'ash-warder',
            x: warder2.x,
            y: warder2.y,
            radius: warder2.radius,
            angle: -Math.PI / 2,
            overkillDamage: 0,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 4,
          },
        ]);
        expect(s.sceneBrightOpenedThisFrame, 'throttled bulwark aura collapse does not set flag').toBe(false);

        // 3) KillEvent.nearDeathHeat volatile detonation (isolate from kill impactRing/spark bright!)
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.damageNumberPool.clear();
        s.hordeSpecialFx.reset();
        s.hitImpactRingBrightCooldownMs = 340;
        s.sparkBrightCooldownMs = 340;
        s.sceneBrightOpenedThisFrame = false;
        s.sim.ashers = [];
        s.consumeSimEvents([
          {
            type: 'kill',
            tick: s.sim.tick,
            targetId: 9102,
            kind: 'flare-skitter',
            x: TURRET_X,
            y: 420,
            radius: 16,
            angle: -Math.PI / 2,
            overkillDamage: 0,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 3,
            nearDeathHeat: 12,
          },
        ]);
        expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]?.bright).toBe(true);
        expect(s.sceneBrightOpenedThisFrame, 'KillEvent.nearDeathHeat volatile sets sceneBrightOpenedThisFrame').toBe(true);
        s.damageNumberPool.spawn({
          x: TURRET_X,
          y: 420,
          damage: 320,
          isCrit: true,
          armorMitigated: false,
          targetId: 'vol-1',
        });
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(false);

        // Throttled volatile detonation repeat MUST NOT re-fire sceneBrightOpenedThisFrame
        s.hitImpactRingBrightCooldownMs = 340;
        s.sparkBrightCooldownMs = 340;
        s.sceneBrightOpenedThisFrame = false;
        s.updateVisualEffects(16, 16, 0, 16, 16);
        s.consumeSimEvents([
          {
            type: 'kill',
            tick: s.sim.tick,
            targetId: 9106,
            kind: 'flare-skitter',
            x: TURRET_X + 20,
            y: 420,
            radius: 16,
            angle: -Math.PI / 2,
            overkillDamage: 0,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 3,
            nearDeathHeat: 12,
          },
        ]);
        expect(s.sceneBrightOpenedThisFrame, 'throttled volatile detonation does not set flag').toBe(false);
      } finally {
        shutdownTestScene(s);
      }
      expect(s.input.listenerCount()).toBe(0);
    });

    it('2B. reverse gap 1: HordeSpecialFxController.notifyExternalBrightBurst clamps/guards/recovers NaN and caps alternating DN <-> Horde FX bursts to <= 3/1000ms', () => {
      // Unit contract on HordeSpecialFxController
      const fx = new HordeSpecialFxController();
      const a11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1,
      };
      const fxExt = fx as unknown as {
        globalBrightCooldownMs: number;
        notifyExternalBrightBurst: (cooldownMs?: number) => void;
      };
      expect(typeof fxExt.notifyExternalBrightBurst).toBe('function');

      // Non-finite or <= 0 inputs are no-ops
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -50]) {
        fxExt.notifyExternalBrightBurst(bad);
        expect(fxExt.globalBrightCooldownMs).toBe(0);
      }

      // Clamps > 340 to 340 and drains cleanly even when isActive() === false
      fxExt.notifyExternalBrightBurst(999);
      expect(fxExt.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
      expect(fx.isActive()).toBe(false);
      expect(fx.hasActiveBrightCooldown()).toBe(true);

      // Monotonic raise: smaller value must not lower active cooldown
      fxExt.notifyExternalBrightBurst(100);
      expect(fxExt.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);

      // Blocks volatile detonation while locked
      fx.update(170, a11y);
      expect(fxExt.globalBrightCooldownMs).toBeCloseTo(170, 5);
      fx.triggerVolatileDetonation(270, 400, 16, a11y, 10);
      expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(false);

      // Drains to 0 at 340ms and allows bright again
      fx.update(170, a11y);
      expect(fxExt.globalBrightCooldownMs).toBe(0);
      fx.triggerVolatileDetonation(270, 420, 16, a11y, 10);
      const activeVols = fx.getActiveVolatileDetonationsView();
      expect(activeVols[activeVols.length - 1]!.bright).toBe(true);

      // NaN corruption in globalBrightCooldownMs recovers fail-closed to clamped
      fx.reset();
      fxExt.globalBrightCooldownMs = Number.NaN;
      fxExt.notifyExternalBrightBurst(HORDE_BRIGHT_COOLDOWN_MS);
      expect(fxExt.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
      fx.triggerEnrageIgnition(270, 380, 18, a11y);
      expect(fx.getActiveEnrageIgnitionsView()[0]!.bright).toBe(false);

      // Scene integration: alternating DN crit & Horde FX every 170ms (5.88 Hz attempt) -> <= 3 bursts in any closed 1000ms window
      const s = createTestScene(76202);
      try {
        s.hordeSpecialFx.reset();
        s.damageNumberRenderer.clear();
        s.damageNumberPool.clear();
        const burstTimesMs: number[] = [];
        let tMs = 0;

        for (let step = 0; step <= 8; step += 1) {
          if (step > 0) {
            tMs += 170;
            s.updateVisualEffects(170, 170, 0, 170, 170);
          }
          if (step % 2 === 0) {
            // Attempt DN bright burst
            s.damageNumberPool.clear();
            s.damageNumberPool.spawn({
              x: TURRET_X,
              y: 360,
              damage: 250 + step,
              isCrit: true,
              armorMitigated: false,
              targetId: `alt-dn-${step}`,
            });
            s.frameDamageNumberStrobeDtMs = step === 0 ? 16 : 170;
            s.renderWorld(1);
            if (s.damageNumberRenderer.openedBrightBurstThisFrame) {
              burstTimesMs.push(tMs);
            }
          } else {
            // Attempt Horde FX volatile bright burst
            s.hordeSpecialFx.triggerVolatileDetonation(TURRET_X, 400 + step, 16, s.accessibility, 12);
            const vols = s.hordeSpecialFx.getActiveVolatileDetonationsView();
            const newest = vols.find((v) => v.progress === 0 && v.y === 400 + step);
            if (newest?.bright) {
              burstTimesMs.push(tMs);
              s.sceneBrightOpenedThisFrame = true;
            }
            s.damageNumberPool.clear();
            s.frameDamageNumberStrobeDtMs = 170;
            s.renderWorld(1);
          }
        }

        expect(burstTimesMs.length).toBeGreaterThanOrEqual(2);
        expect(
          maxCountInClosed1000msWindow(burstTimesMs),
          `DN <-> Horde FX alternating bursts must be <= 3/1000ms (got [${burstTimesMs.join(', ')}])`,
        ).toBeLessThanOrEqual(3);
      } finally {
        shutdownTestScene(s);
      }
      expect(s.input.listenerCount()).toBe(0);
    });

    it('2C. reverse gap 2: DN bright locks acquireExpansionBright & syncVacuumLaneBrightStates (including pre-aged lanes) fail-closed across bad strictStrobeDtMs and caps alternating DN <-> Expansion bursts to <= 3/1000ms', () => {
      const s = createTestScene(76203);
      try {
        s.damageNumberRenderer.clear();
        s.damageNumberPool.clear();
        s.expansionBrightCooldownMs = 0;
        s.vacuumLaneBrightCooldownMs = 0;

        // Open DN bright burst on frame 0
        s.damageNumberPool.spawn({
          x: TURRET_X,
          y: 360,
          damage: 280,
          isCrit: true,
          armorMitigated: false,
          targetId: 'exp-dn-0',
        });
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(true);
        expect(s.externalExpansionBrightLockMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        // Preserves R73 invariant: expansionBrightCooldownMs itself is NOT artificially mutated
        expect(s.expansionBrightCooldownMs).toBe(0);

        // Immediate expansion bright & pre-aged vacuum lane MUST be locked!
        expect(s.acquireExpansionBright(0, 10, 1)).toBe(false);
        s.sim.tick = 100;
        s.syncVacuumLaneBrightStates([
          {
            id: 7601,
            x0: TURRET_X,
            y0: 200,
            x1: TURRET_X,
            y1: 600,
            halfWidthPx: 40,
            remainingTicks: 30,
            maxTicks: 60,
            createdAtTick: 70,
          },
        ]);
        expect(s.isVacuumLaneBright(7601), 'pre-aged vacuum lane blocked during DN 340ms lock').toBe(false);

        // Fail-closed against NaN / Infinity / -Infinity / 0 / negative strictStrobeDtMs
        for (const badDt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -50]) {
          s.updateVisualEffects(500, 500, 0, 500, badDt);
          expect(s.externalExpansionBrightLockMs, `badDt=${badDt}: lock stays 340`).toBeCloseTo(340, 5);
          expect(s.acquireExpansionBright(0, 11, 1), `badDt=${badDt}: still blocked`).toBe(false);
        }

        // Corrupted externalExpansionBrightLockMs (NaN / >340) recovers fail-closed
        s.externalExpansionBrightLockMs = Number.NaN;
        expect(s.acquireExpansionBright(0, 12, 1)).toBe(false);
        s.updateVisualEffects(16, 16, 0, 16, 16);
        expect(s.externalExpansionBrightLockMs).toBeCloseTo(340, 5);

        s.externalExpansionBrightLockMs = 9999;
        s.updateVisualEffects(100, 100, 0, 100, 100);
        expect(s.externalExpansionBrightLockMs).toBeCloseTo(240, 5);

        // Resets cleanly on resetTransientWorldFxPools
        s.resetTransientWorldFxPools();
        expect(s.externalExpansionBrightLockMs).toBe(0);

        // Alternating 170ms (5.88 Hz attempt) DN <-> acquireExpansionBright across 1.36s -> <= 3/1000ms
        s.damageNumberRenderer.clear();
        s.damageNumberPool.clear();
        const burstTimesMs: number[] = [];
        let tMs = 0;
        for (let step = 0; step <= 8; step += 1) {
          if (step > 0) {
            tMs += 170;
            s.updateVisualEffects(170, 170, 0, 170, 170);
          }
          if (step % 2 === 0) {
            s.damageNumberPool.clear();
            s.damageNumberPool.spawn({
              x: TURRET_X,
              y: 360,
              damage: 310 + step,
              isCrit: true,
              armorMitigated: false,
              targetId: `alt-exp-dn-${step}`,
            });
            s.frameDamageNumberStrobeDtMs = step === 0 ? 16 : 170;
            s.renderWorld(1);
            if (s.damageNumberRenderer.openedBrightBurstThisFrame) {
              burstTimesMs.push(tMs);
            }
          } else {
            const granted = s.acquireExpansionBright(0, 200 + step, 1);
            if (granted) {
              burstTimesMs.push(tMs);
            }
            s.damageNumberPool.clear();
            s.frameDamageNumberStrobeDtMs = 170;
            s.renderWorld(1);
          }
        }
        expect(burstTimesMs.length).toBeGreaterThanOrEqual(2);
        expect(
          maxCountInClosed1000msWindow(burstTimesMs),
          `DN <-> Expansion alternating bursts must be <= 3/1000ms (got [${burstTimesMs.join(', ')}])`,
        ).toBeLessThanOrEqual(3);
      } finally {
        shutdownTestScene(s);
      }
      expect(s.input.listenerCount()).toBe(0);
    });
  });

  // =========================================================================
  // 3. R76-D3 — #80A 3 world/HUD heat_flare graphics + Top Boss HP bar sync
  // =========================================================================
  describe('R76-D3: unified 340ms heat_flare hysteresis across Boss ring/danger, Turret arc, Bottom bar & Top Boss HP bar', () => {
    function sampleAllFourSurfaces(s: SceneProbe): {
      bossRingVent: boolean;
      turretArcVent: boolean;
      bottomBarVent: boolean;
      topHudVent: boolean;
    } {
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.hudGfx.clear();
      s.renderWorld(1);
      s.renderHud();

      // Surface 1: Boss heat_flare ring / outer danger ring (y < 600 in worldGfx)
      const bossWorldTris = s.worldGfx.triangles.filter((t) => (t.y0 + t.y1 + t.y2) / 3 < 600);
      const bossHasCyan = bossWorldTris.some((t) => isCoolCyan(t.color));
      const bossHasCoral = bossWorldTris.some((t) => isCoralDanger(t.color));
      expect(
        bossHasCyan !== bossHasCoral,
        `Surface 1 (Boss ring) must cleanly render either cool-cyan or coral-danger (cyan=${bossHasCyan}, coral=${bossHasCoral})`,
      ).toBe(true);

      // Surface 2: Turret heat arc preview (y > 760 in worldGfx; backed cyan vent arc vs amber/crimson surge arc)
      const turretWorldTris = s.worldGfx.triangles.filter((t) => (t.y0 + t.y1 + t.y2) / 3 > 760);
      const turretHasCyan = turretWorldTris.some((t) => isCoolCyan(t.color));
      const turretHasCapTick = turretWorldTris.some(
        (t) => t.color === 0xf4685e || t.color === 0xfda4af,
      );
      expect(
        turretHasCyan !== turretHasCapTick,
        `Surface 2 (Turret arc) must cleanly render either cool-cyan vent or overheat cap surge (cyan=${turretHasCyan}, cap=${turretHasCapTick})`,
      ).toBe(true);

      // Surface 3: Bottom HUD heat bar preview (y=939, h=5 in hudGfx)
      const barRects = s.hudGfx.rects.filter(
        (r) => Math.abs(r.y - 939) < 0.1 && Math.abs(r.h - 5) < 0.1,
      );
      const barHasCyan = barRects.some((r) => isCoolCyan(r.color));
      const barHasAmberSurge = barRects.some(
        (r) => (r.color === 0xf59e0b || r.color === 0xfbbf24) && r.x > 18 + 206 * 0.8,
      );
      expect(
        barHasCyan !== barHasAmberSurge,
        `Surface 3 (Bottom heat bar) must cleanly render either cool-cyan vent or amber surge (cyan=${barHasCyan}, amber=${barHasAmberSurge})`,
      ).toBe(true);

      // Surface 4: Top Boss HP bar tag code (9 vs 10)
      expect(
        s.lastBossBarTelegraphTagCode === 9 || s.lastBossBarTelegraphTagCode === 10,
        `Surface 4 (Top Boss bar) tag must be 9 or 10 (got ${s.lastBossBarTelegraphTagCode})`,
      ).toBe(true);
      const topHudVent = s.lastBossBarTelegraphTagCode === 9;
      if (topHudVent) {
        expect(s.bossBarHpLabel.text).toContain('[泄压就绪]');
      } else {
        expect(s.bossBarHpLabel.text).toContain('[停火泄压]');
      }

      return {
        bossRingVent: bossHasCyan,
        turretArcVent: turretHasCyan,
        bottomBarVent: barHasCyan,
        topHudVent,
      };
    }

    it('3A. 60-tick (1.0s) tap-fire with ashrain (every 8 ticks) and ridgebreaker (every 12 ticks) across Flash=100% and Flash=0% keeps all 4 surfaces 100% synchronized intra-frame and <= 3 flips/1000ms', () => {
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly turretId: TurretId;
        readonly periodTicks: number;
        readonly flashEnabled: boolean;
        readonly flashIntensity: number;
      }> = [
        { label: 'ashrain Flash=100%', turretId: 'ashrain', periodTicks: 8, flashEnabled: true, flashIntensity: 1.0 },
        { label: 'ashrain Flash=0%', turretId: 'ashrain', periodTicks: 8, flashEnabled: false, flashIntensity: 0 },
        { label: 'ridgebreaker Flash=100%', turretId: 'ridgebreaker', periodTicks: 12, flashEnabled: true, flashIntensity: 1.0 },
        { label: 'ridgebreaker Flash=0%', turretId: 'ridgebreaker', periodTicks: 12, flashEnabled: false, flashIntensity: 0 },
      ];

      for (const tc of cases) {
        const s = createTestScene(76300 + cases.indexOf(tc));
        try {
          const sim = makeEmptyCombatState(76350 + cases.indexOf(tc), tc.turretId);
          sim.tide = 15;
          sim.turret.spec = { ...sim.turret.spec, maxHeat: 100, coolRate: 0 };
          sim.turret.heat = 86; // 86 + 16 = 102 >= 100 so Boss outer danger ring & turret cap tick are active!
          sim.turret.shotsFired = 4;
          sim.turret.overheated = false;
          sim.turret.recoil = 0.4;
          sim.turret.fireCooldown = tc.turretId === 'ridgebreaker' ? 2.5 : 0.08;
          const boss = makeHeatFlareBoss(sim, 'tidebringer-breachfang', 15, 50, TURRET_X, 280);
          s.sim = sim;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tc.flashEnabled,
            flashIntensity: tc.flashIntensity,
          };

          const dt = 1000 / 60;
          let simTimeMs = 0;
          s.visualTimeMs = 0;
          s.bossPresentation.update(
            { tide: 15, tideTick: 400, pendingSpawns: [], activeBoss: boss, visualTimeMs: 0 },
            16,
            s.accessibility,
          );

          const initial = sampleAllFourSurfaces(s);
          expect(initial.bossRingVent, `${tc.label} init S1==S4`).toBe(initial.topHudVent);
          expect(initial.turretArcVent, `${tc.label} init S2==S4`).toBe(initial.topHudVent);
          expect(initial.bottomBarVent, `${tc.label} init S3==S4`).toBe(initial.topHudVent);

          let prevRaw = isTurretHeatFlareVentReady(s.sim.turret);
          let rawFlips = 0;
          let prevDisplayed = initial.topHudVent;
          const displayedSwitchTimesMs: number[] = [];

          for (let frame = 1; frame <= 60; frame += 1) {
            // Tap-fire 1 tick every periodTicks (ashrain every 8 ticks -> 7.5 Hz; ridgebreaker every 12 ticks -> 5.0 Hz)
            const holdFire = frame % tc.periodTicks === 0;
            // Keep barrel warm below overheat cap & boss telegraph alive across the full 1.0s test window
            s.sim.turret.heat = 86;
            s.sim.turret.overheated = false;
            if (tc.turretId === 'ridgebreaker') {
              // Keep fireCooldown > 0 so ceaseFireTicks gates vent-ready (7 ticks) and tap wantsFire wipes it cleanly
              s.sim.turret.fireCooldown = 1.5;
            }
            boss.telegraphKind = 'heat_flare';
            boss.telegraphTicksLeft = Math.max(5, 50 - (frame % 40));
            stepSim(s.sim, { aimX: TURRET_X, aimY: 280, holdFire });
            s.sim.turret.heat = 86;
            s.sim.turret.overheated = false;

            const rawReady = isTurretHeatFlareVentReady(s.sim.turret);
            if (rawReady !== prevRaw) {
              rawFlips += 1;
              prevRaw = rawReady;
            }

            simTimeMs += dt;
            s.visualTimeMs = simTimeMs;
            s.updateVisualEffects(dt, dt, 0, dt, dt);
            s.bossPresentation.update(
              { tide: 15, tideTick: 400 + frame, pendingSpawns: [], activeBoss: boss, visualTimeMs: simTimeMs },
              dt,
              s.accessibility,
            );

            const sample = sampleAllFourSurfaces(s);
            // Zero intra-frame desync across all 4 surfaces!
            expect(sample.bossRingVent, `${tc.label} f=${frame}: Boss ring matches Top HUD`).toBe(sample.topHudVent);
            expect(sample.turretArcVent, `${tc.label} f=${frame}: Turret arc matches Top HUD`).toBe(sample.topHudVent);
            expect(sample.bottomBarVent, `${tc.label} f=${frame}: Bottom bar matches Top HUD`).toBe(sample.topHudVent);

            if (sample.topHudVent !== prevDisplayed) {
              displayedSwitchTimesMs.push(simTimeMs);
              prevDisplayed = sample.topHudVent;
            }
          }

          expect(
            rawFlips,
            `${tc.label}: raw isTurretHeatFlareVentReady must actually strobe (>= 9 raw flips in 1.0s)`,
          ).toBeGreaterThanOrEqual(9);
          expect(
            maxCountInClosed1000msWindow(displayedSwitchTimesMs),
            `${tc.label}: all 4 surfaces must flip <= 3 times in any closed 1000ms window (got [${displayedSwitchTimesMs.map((v) => v.toFixed(1)).join(', ')}])`,
          ).toBeLessThanOrEqual(3);
        } finally {
          shutdownTestScene(s);
        }
        expect(s.input.listenerCount()).toBe(0);
      }
    });

    it('3B. fails closed on NaN/Infinity/<=0 strictStrobeDtMs across all 4 surfaces and exits immediately on overheat, telegraph end, and upgrade/defeat/victory phases', () => {
      const s = createTestScene(76399);
      try {
        const sim = makeEmptyCombatState(76398, 'cinderlob');
        sim.tide = 15;
        sim.turret.spec = { ...sim.turret.spec, maxHeat: 100, coolRate: 0 };
        sim.turret.heat = 86;
        sim.turret.shotsFired = 6;
        sim.turret.overheated = false;
        sim.turret.recoil = 0.4;
        sim.turret.fireCooldown = 0.1;
        const boss = makeHeatFlareBoss(sim, 'tidebringer-breachfang', 15, 45, TURRET_X, 280);
        s.sim = sim;
        s.visualTimeMs = 100;
        s.bossPresentation.update(
          { tide: 15, tideTick: 400, pendingSpawns: [], activeBoss: boss, visualTimeMs: 100 },
          16,
          s.accessibility,
        );

        // Initial firing state (10) -> all 4 surfaces warm/coral
        const init = sampleAllFourSurfaces(s);
        expect(init).toEqual({
          bossRingVent: false,
          turretArcVent: false,
          bottomBarVent: false,
          topHudVent: false,
        });

        // First flip 10 -> 9 happens instantaneously across all 4 surfaces and arms 340ms hold
        s.sim.turret.recoil = 0;
        s.sim.turret.fireCooldown = 0;
        const flipped = sampleAllFourSurfaces(s);
        expect(flipped).toEqual({
          bossRingVent: true,
          turretArcVent: true,
          bottomBarVent: true,
          topHudVent: true,
        });
        expect(s.heatFlareHudTagHoldMs).toBeCloseTo(340, 5);

        // Attempt flip back to 10 under bad strictStrobeDtMs: all 4 surfaces stay held at vent-ready (9)
        s.sim.turret.recoil = 0.5;
        s.sim.turret.fireCooldown = 0.1;
        for (const badDt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -50]) {
          s.updateVisualEffects(500, 500, 0, 500, badDt);
          const held = sampleAllFourSurfaces(s);
          expect(held, `badDt=${badDt}: all 4 surfaces remain fail-closed at vent-ready`).toEqual({
            bossRingVent: true,
            turretArcVent: true,
            bottomBarVent: true,
            topHudVent: true,
          });
        }

        // Instant exit on overheat: hold clears immediately
        s.sim.turret.overheated = true;
        s.sim.turret.heat = 100;
        s.worldGfx.clear();
        s.hudGfx.clear();
        s.renderWorld(1);
        s.renderHud();
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);
        expect(s.lastBossBarTelegraphTagCode).toBe(4);

        // Re-arm hold, then verify instant exit on telegraph end
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 86;
        s.sim.turret.recoil = 0.4;
        s.sim.turret.fireCooldown = 0.1;
        sampleAllFourSurfaces(s);
        s.sim.turret.recoil = 0;
        s.sim.turret.fireCooldown = 0;
        sampleAllFourSurfaces(s);
        expect(s.heatFlareHudTagHoldMs).toBeCloseTo(340, 5);

        boss.telegraphTicksLeft = 0;
        s.worldGfx.clear();
        s.hudGfx.clear();
        s.renderWorld(1);
        s.renderHud();
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);

        // Re-arm hold, then verify drawBossHudAndWarning early-return on upgrade / defeat / victory clears hold (Red-Team R74 note #2)
        for (const endPhase of ['upgrade', 'defeat', 'victory'] as const) {
          s.sim.phase = 'combat';
          boss.telegraphKind = 'heat_flare';
          boss.telegraphTicksLeft = 40;
          s.sim.turret.recoil = 0.4;
          s.sim.turret.fireCooldown = 0.1;
          sampleAllFourSurfaces(s);
          s.sim.turret.recoil = 0;
          s.sim.turret.fireCooldown = 0;
          sampleAllFourSurfaces(s);
          expect(s.heatFlareHudTagHoldCode).toBe(9);
          expect(s.heatFlareHudTagHoldMs).toBeGreaterThan(0);

          s.sim.phase = endPhase;
          s.hudGfx.clear();
          s.drawBossHudAndWarning(s.hudGfx);
          expect(s.heatFlareHudTagHoldCode, `phase=${endPhase}: clears heatFlareHudTagHoldCode`).toBe(0);
          expect(s.heatFlareHudTagHoldMs, `phase=${endPhase}: clears heatFlareHudTagHoldMs`).toBe(0);
          expect(s.heatFlareHudTagBossId, `phase=${endPhase}: clears heatFlareHudTagBossId`).toBe(-1);
        }
      } finally {
        shutdownTestScene(s);
      }
      expect(s.input.listenerCount()).toBe(0);
    });
  });
});
