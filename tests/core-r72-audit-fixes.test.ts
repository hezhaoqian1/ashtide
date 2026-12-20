import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_REDLINE_MAX_RATIO,
  resolveThrottleRedlineState,
  type DamageNumberSpawnParams,
} from '../src/render/index.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  TURRET_X,
  applyUpgradeCard,
  computeExpansionPassiveCoolMult,
  computeSurvivalFireRateMult,
  createSimState,
  getCryoHotFireRateMultExpansion,
  getThrottleTierSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

const { MockSceneBase } = vi.hoisted(() => {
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
    public width = 60;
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
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(color?: string): this {
      if (color !== undefined) this.style.color = color;
      return this;
    }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(): this { return this; }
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
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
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
      graphics: () => new StubGraphics(),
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

  return { MockSceneBase };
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

const FULL_POOL_WITH_3A: readonly AnyUpgradeCardDef[] = ALL_UPGRADE_CARDS;

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `R72第${tide}潮`,
  isBossTide: false,
  intermissionTicks: 0,
  groups: [
    {
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
      count: 0,
      spawnIntervalTicks: 10,
      startDelayTicks: 0,
      laneX: [TURRET_X],
    },
  ],
});

function makeEmptySim(
  seed: number,
  turretId?: keyof typeof TURRET_BY_ID,
  specOverrides: Partial<typeof DEFAULT_TURRET_SPEC> = {},
): SimState {
  const sim = createSimState(seed, {
    ...(turretId !== undefined
      ? turretDefToCreateSimOptions(TURRET_BY_ID[turretId])
      : {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            spreadRad: 0,
            heatSpreadRad: 0,
            critChance: 0,
            ...specOverrides,
          },
        }),
    maxHp: 5000,
    enableUpgrades: false,
    upgradeCards: FULL_POOL_WITH_3A,
    tideProvider: emptyTideProvider,
  });
  sim.tide = 5;
  sim.tideState.totalToSpawn = 999;
  sim.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
  return sim;
}

function makeIronspineBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 100,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'armored',
    x: TURRET_X,
    y: DEFENSE_LINE_Y,
    vx: 0,
    vy: 0,
    radius: 38,
    hp: 370, // Phase 2 gate is 560 * 0.65 = 364
    maxHp: 560,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.9,
    baseHardness: 0.9,
    speed: 30,
    contactDamage: 35,
    reward: 65,
    isBoss: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    entranceComplete: true,
    stopRange: 0,
    meleeAttackIntervalTicks: 120,
    meleeAttackCooldownTicks: 120,
    kbResist: 0.85,
    ...overrides,
  };
}

function makeBystander(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 200,
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x: TURRET_X,
    y: 655, // Ironspine P1->P2 safeStandoffY = 820 - max(38+28, 330*0.5) = 655
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 500,
    maxHp: 500,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeProjectile(overrides: Partial<Projectile> & { readonly id: number; readonly x: number; readonly y: number }): Projectile {
  return {
    weaponId: 'ridgebreaker',
    prevX: overrides.x,
    prevY: overrides.y,
    vx: 0,
    vy: -1200,
    radius: 5,
    damage: 40,
    baseDamage: overrides.damage ?? 40,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 30,
    ...overrides,
  };
}

interface SceneProbe {
  sim: SimState;
  hitSecondaryFlagsScratch: Uint8Array;
  damageNumberPool: {
    spawnBatch: (batch: readonly DamageNumberSpawnParams[], replace?: boolean) => unknown;
  };
  computeEffectiveNetHeatPerSec: () => number;
  isTurretInCryoInversionBand: () => boolean;
  sampleReticleThermalMetrics: () => {
    readonly redlineSuppressed: boolean;
    readonly valid: boolean;
  };
  sampleReticleChamberMetrics: () => {
    readonly effectiveFireRate: number;
    readonly shotIntervalSec: number;
    readonly fireCooldown: number;
    readonly chamberProgress: number;
    readonly heavyCadence: boolean;
    readonly chambering: boolean;
    readonly valid: boolean;
  };
  consumeSimEvents: (events: readonly SimEvent[], overheatedBeforeTick?: boolean) => boolean;
  capturePreStepSnapshots?: () => void;
}

function createSceneProbe(sim: SimState): { scene: AshtideScene; probe: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  const probe = scene as unknown as SceneProbe;
  probe.sim = sim;
  return { scene, probe };
}

describe('R72 Audit Fixes (Strict RED -> GREEN)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('[R72-D1] throttleRedline imminent-overheat threshold decoupled from low redlineMaxRatio (#26)', () => {
    it('suppresses false critical alert, danger pulse, and 11-19 Hz turret jitter across [30%, 90%) when redlineMaxRatio = 0.30', () => {
      const a11y = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // Inside #26 inverted Redline [0.10, 0.30]: redline active, zero danger/jitter
      const inLowRedline = resolveThrottleRedlineState(
        {
          heatRatio: 0.2,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.1,
          redlineMaxRatio: 0.3,
          redlineDamageBonus: 0.45,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      expect(inLowRedline.inRedlineZone).toBe(true);
      expect(inLowRedline.zone).toBe('redline');
      expect(inLowRedline.inCriticalZone).toBe(false);
      expect(inLowRedline.inDangerZone).toBe(false);
      expect(inLowRedline.dangerUrgency).toBe(0);
      expect(inLowRedline.turretJitterX).toBe(0);
      expect(inLowRedline.turretJitterY).toBe(0);
      expect(inLowRedline.redlineBadgeText).toBe('红线 +45%');

      // Above #26 redlineMaxRatio (0.30) and up to exact 0.90 (inclusive):
      // MUST NOT trigger critical badge, danger zone, danger pulse, or turret jitter!
      const atBoundary90 = resolveThrottleRedlineState(
        {
          heatRatio: DEFAULT_REDLINE_MAX_RATIO,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.1,
          redlineMaxRatio: 0.3,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      const atDangerEdge = resolveThrottleRedlineState(
        {
          heatRatio: DEFAULT_REDLINE_MAX_RATIO + 0.001,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.1,
          redlineMaxRatio: 0.3,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );

      for (const ratio of [0.35, 0.5, 0.75, 0.89, 0.9]) {
        const st = resolveThrottleRedlineState(
          {
            heatRatio: ratio,
            overheated: false,
            visualTimeMs: 137,
            throttleTier: 1,
            redlineMinRatio: 0.1,
            redlineMaxRatio: 0.3,
            shakeEnabled: true,
            shakeIntensity: 1,
          },
          a11y,
        );
        expect(st.inRedlineZone, `heat=${ratio}`).toBe(false);
        expect(st.inCriticalZone, `heat=${ratio}`).toBe(false);
        expect(st.inDangerZone, `heat=${ratio}`).toBe(false);
        expect(st.zone, `heat=${ratio}`).toBe(ratio >= 0.45 ? 'warm' : 'cool');
        expect(st.dangerUrgency, `heat=${ratio}`).toBe(0);
        expect(st.dangerUrgentPulseAlpha, `heat=${ratio}`).toBe(0);
        expect(st.dangerBorderAlpha, `heat=${ratio}`).toBe(0);
        expect(st.turretJitterX, `heat=${ratio}`).toBe(0);
        expect(st.turretJitterY, `heat=${ratio}`).toBe(0);
        expect(st.redlineBadgeText, `heat=${ratio}`).toBe('');
        if (ratio >= 0.45) {
          expect(st.barrelGlowAlpha, `heat=${ratio}`).toBeLessThan(atDangerEdge.barrelGlowAlpha);
        }
      }

      // [R160-4 Option A] Exact 0.90 stays non-danger; strictly > 0.90 (0.901) engages danger/critical/jitter cleanly
      expect(atBoundary90.inDangerZone).toBe(false);
      expect(Math.hypot(atBoundary90.turretJitterX, atBoundary90.turretJitterY)).toBe(0);
      expect(atDangerEdge.inDangerZone).toBe(true);
      expect(atDangerEdge.dangerUrgency).toBeCloseTo(0.01, 4);
      expect(Math.hypot(atDangerEdge.turretJitterX, atDangerEdge.turretJitterY)).toBeGreaterThan(0);

      const at95 = resolveThrottleRedlineState(
        {
          heatRatio: 0.95,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.1,
          redlineMaxRatio: 0.3,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      expect(at95.inDangerZone).toBe(true);
      expect(at95.inCriticalZone).toBe(true);
      expect(at95.zone).toBe('critical');
      expect(at95.dangerUrgency).toBeCloseTo(0.5, 4);
      expect(at95.redlineBadgeText).toBe('临界');
      expect(Math.hypot(at95.turretJitterX, at95.turretJitterY)).toBeGreaterThan(0);

      // Default [0.70, 0.90] behavior remains 100% preserved
      const def95 = resolveThrottleRedlineState(
        {
          heatRatio: 0.95,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.7,
          redlineMaxRatio: 0.9,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      expect(def95.inDangerZone).toBe(true);
      expect(def95.inCriticalZone).toBe(true);
      expect(def95.dangerUrgency).toBeCloseTo(0.5, 4);

      // Edge cases: NaN redlineMaxRatio falls back to DEFAULT_REDLINE_MAX_RATIO (0.90),
      // inverted bounds (min=0.80, max=0.20) normalize without false danger < 0.90,
      // and degenerate redlineMaxRatio = 1.0 stays strictly finite with zero jitter below 1.0.
      const nanMax = resolveThrottleRedlineState(
        {
          heatRatio: 0.85,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.1,
          redlineMaxRatio: Number.NaN,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      expect(nanMax.redlineMaxRatio).toBe(DEFAULT_REDLINE_MAX_RATIO);
      expect(nanMax.inDangerZone).toBe(false);
      expect(nanMax.inCriticalZone).toBe(false);
      expect(nanMax.turretJitterX).toBe(0);
      expect(nanMax.turretJitterY).toBe(0);

      const inverted = resolveThrottleRedlineState(
        {
          heatRatio: 0.85,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.8,
          redlineMaxRatio: 0.2,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      expect(inverted.redlineMinRatio).toBe(0.2);
      expect(inverted.redlineMaxRatio).toBe(0.8);
      expect(inverted.inDangerZone).toBe(false);
      expect(inverted.inCriticalZone).toBe(false);
      expect(inverted.dangerUrgency).toBe(0);
      expect(inverted.turretJitterX).toBe(0);
      expect(inverted.turretJitterY).toBe(0);

      const maxOneBelow = resolveThrottleRedlineState(
        {
          heatRatio: 0.95,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.8,
          redlineMaxRatio: 1.0,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      expect(maxOneBelow.inRedlineZone).toBe(true);
      expect(maxOneBelow.inDangerZone).toBe(false);
      expect(maxOneBelow.inCriticalZone).toBe(false);
      expect(maxOneBelow.dangerUrgency).toBe(0);
      expect(maxOneBelow.turretJitterX).toBe(0);
      expect(maxOneBelow.turretJitterY).toBe(0);

      const maxOneAtCap = resolveThrottleRedlineState(
        {
          heatRatio: 1.0,
          overheated: false,
          visualTimeMs: 137,
          throttleTier: 1,
          redlineMinRatio: 0.8,
          redlineMaxRatio: 1.0,
          shakeEnabled: true,
          shakeIntensity: 1,
        },
        a11y,
      );
      expect(Number.isFinite(maxOneAtCap.dangerUrgency)).toBe(true);
      expect(Number.isFinite(maxOneAtCap.barrelGlowAlpha)).toBe(true);
      expect(maxOneAtCap.dangerUrgency).toBe(0);
      expect(maxOneAtCap.inDangerZone).toBe(false);
    });
  });

  describe('[R72-D2] Boss phase-transition recoil rebuilds projectile spatial grid & revalidates swept candidates', () => {
    it('prevents same-tick projectile tunneling miss through a bystander relocated across 64px spatial grid columns by Boss phase recoil', () => {
      // Place Boss at x=250 and bystander (radius=22) at x=255 (both in 64px grid cell 4: [192, 256)).
      // Ironspine P1->P2 recoil to (250, 655) relocates bystander rightward into cell 5 (~x=308+).
      // A same-tick projectile passing at x = relocatedX + 14 (within bystander's radius=22) has
      // search minX > 256 (cell 5+), so stale cell-4 indexing makes the projectile tunnel through for 0 dmg!
      const probeSim = makeEmptySim(72021);
      const probeBoss = makeIronspineBoss({ id: 101, x: 250 });
      const probeBystander = makeBystander({ id: 201, x: 255, y: 655, radius: 22 });
      probeSim.ashers.push(probeBoss, probeBystander);
      probeSim.projectiles.push(
        makeProjectile({
          id: 1,
          x: 250,
          y: DEFENSE_LINE_Y + 6,
          vy: -1200,
          radius: 5,
          damage: 40,
        }),
      );
      const probeEvents = stepSim(probeSim, { aimX: 250, aimY: 400, holdFire: false });
      expect(probeEvents.some((e) => e.type === 'boss_phase_change')).toBe(true);
      const relocatedX = probeBystander.x;
      const relocatedY = probeBystander.y;
      // Confirm Ironspine recoiled and pushed bystander rightward into the next 64px column
      expect(probeBoss.y).toBeCloseTo(655, 1);
      expect(relocatedX - 255).toBeGreaterThanOrEqual(48);
      expect(Math.floor((relocatedX + 64) / 64)).not.toBe(Math.floor((255 + 64) / 64));

      // Now replay with a 2nd same-tick projectile grazing bystander's outer edge (still strictly inside radius=22)
      const shotX = relocatedX + 14;
      const sim = makeEmptySim(72021);
      const boss = makeIronspineBoss({ id: 101, x: 250 });
      const bystander = makeBystander({ id: 201, x: 255, y: 655, radius: 22, hp: 500, maxHp: 500 });
      sim.ashers.push(boss, bystander);
      sim.projectiles.push(
        makeProjectile({
          id: 1,
          x: 250,
          y: DEFENSE_LINE_Y + 6,
          vy: -1200,
          radius: 5,
          damage: 40,
        }),
        makeProjectile({
          id: 2,
          x: shotX,
          y: relocatedY + 20,
          vy: -2400,
          radius: 4,
          damage: 75,
        }),
      );

      const events = stepSim(sim, { aimX: 250, aimY: 400, holdFire: false });
      expect(events.some((e) => e.type === 'boss_phase_change')).toBe(true);
      expect(bystander.x).toBeCloseTo(relocatedX, 4);
      // Projectile #2 MUST hit the relocated bystander instead of tunneling through stale spatial grid cells!
      expect(bystander.hp).toBeLessThan(500);
      expect(events.some((e) => e.type === 'hit' && e.targetId === bystander.id)).toBe(true);
    });

    it('prevents same-tick piercing phantom-hit on a bystander relocated >= 49px off-beam by Boss phase recoil', () => {
      const sim = makeEmptySim(72022);
      const boss = makeIronspineBoss({ id: 102 });
      const bystander = makeBystander({ id: 202, x: TURRET_X, y: 655, hp: 500, maxHp: 500 });
      sim.ashers.push(boss, bystander);

      // Single piercing beam sweeping from y=826 up through y=626 in one tick (covers both Boss at 820 & bystander at 655)
      sim.projectiles.push(
        makeProjectile({
          id: 1,
          x: TURRET_X,
          y: DEFENSE_LINE_Y + 6,
          vy: -12_000,
          radius: 4,
          damage: 50,
          pierceLeft: 3,
        }),
      );

      const events = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(events.some((e) => e.type === 'boss_phase_change')).toBe(true);
      expect(Math.abs(bystander.x - TURRET_X)).toBeGreaterThanOrEqual(49);
      // Bystander was relocated far off x=TURRET_X before the pierce step reached k=1: MUST NOT take phantom damage!
      expect(bystander.hp).toBe(500);
      expect(events.some((e) => e.type === 'hit' && e.targetId === bystander.id)).toBe(false);
    });
  });

  describe('[R72-D3] stepAshersAndBreaches refreshes preMoveX/YScratch after boss_phase_change recoil', () => {
    it('does not teleport a relocated earlier enemy back inside stationary Ironspine after melee counter-salvo/trench-spike phase recoil', () => {
      const sim = makeEmptySim(72031);
      expect(applyUpgradeCard(sim, 'survival-trench-baffle')).toBe(true);

      // Put bystander at index 0 (k < i) so its preMoveXScratch[0] is captured BEFORE Boss at index 1!
      // Give bystander slight downward speed so it is treated as a moving asher in separateMovingAshers.
      const bystander = makeBystander({
        id: 203,
        x: TURRET_X,
        y: 655,
        speed: 12,
        vy: 12,
        hp: 500,
        maxHp: 500,
      });
      const boss = makeIronspineBoss({
        id: 103,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        hp: 370,
        maxHp: 560,
        meleeAttackCooldownTicks: 1, // Attacks turret immediately this tick -> triggers #52 trench_spike -> P1->P2 recoil!
      });
      sim.ashers.push(bystander, boss);

      const events = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(events.some((e) => e.type === 'trench_spike')).toBe(true);
      expect(events.some((e) => e.type === 'boss_phase_change' && e.targetId === boss.id)).toBe(
        true,
      );
      expect(boss.y).toBeCloseTo(655, 1);

      const dist = Math.hypot(bystander.x - boss.x, bystander.y - boss.y);
      const minClear = (boss.radius + bystander.radius) * 0.9;
      // Without refreshing preMoveXScratch[0] on boss_phase_change, clampMoverX teleports bystander ~50px back inside Boss (>85% overlap)!
      expect(dist).toBeGreaterThanOrEqual(minClear);
    });

    it('also refreshes preMoveXScratch[k] on ranged spit branch when counter-salvo triggers Boss phase recoil', () => {
      const sim = makeEmptySim(72032);
      expect(applyUpgradeCard(sim, 'survival-reactive-counterbarrage')).toBe(true);

      const bystander = makeBystander({
        id: 204,
        x: TURRET_X,
        y: 655,
        speed: 12,
        vy: 12,
        hp: 500,
        maxHp: 500,
      });
      // Self-destructing ranged attacker (like flare-skitter) at index 1 fires spit -> triggers #10 counter-salvo -> hits nearest enemy (wall-adjacent Boss at index 2)!
      const spitter = makeBystander({
        id: 205,
        kind: 'flare-skitter',
        name: '耀屑疾蛛',
        archetype: 'spitter',
        x: 120,
        y: DEFENSE_LINE_Y - 220,
        stopRange: 220,
        rangedAttackIntervalTicks: 60,
        rangedCooldownTicks: 1,
        selfDestructOnAttack: true,
        contactDamage: 15,
        speed: 20,
        hp: 500,
        maxHp: 500,
      });
      const boss = makeIronspineBoss({
        id: 104,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        hp: 365,
        maxHp: 560,
        meleeAttackCooldownTicks: 120,
      });
      sim.ashers.push(bystander, spitter, boss);

      const events = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(events.some((e) => e.type === 'boss_phase_change' && e.targetId === boss.id)).toBe(
        true,
      );
      expect(boss.y).toBeCloseTo(655, 1);

      const dist = Math.hypot(bystander.x - boss.x, bystander.y - boss.y);
      const minClear = (boss.radius + bystander.radius) * 0.9;
      expect(dist).toBeGreaterThanOrEqual(minClear);
    });

    it('handles bulwark_slam followed by boss_phase_change in the same resolveEnemyAttackOnTurret slice without early-break shadowing', () => {
      const sim = makeEmptySim(72033);
      expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam')).toBe(true);
      expect(applyUpgradeCard(sim, 'survival-trench-baffle')).toBe(true);
      sim.cardMods.ventBarrierHp = 20;

      const bystander = makeBystander({
        id: 206,
        x: TURRET_X,
        y: 655,
        speed: 12,
        vy: 12,
        hp: 500,
        maxHp: 500,
      });
      // Set Boss hp above P2 gate (364) so bulwark_slam emits FIRST without phasing yet,
      // then trench_spike triggers boss_phase_change SECOND in the same attack slice.
      const boss = makeIronspineBoss({
        id: 105,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        shield: 0,
        maxShield: 0,
        hp: 450,
        maxHp: 560,
        meleeAttackCooldownTicks: 1,
      });
      // Tune bulwark base dmg low enough so bulwark_slam fires & leaves hp > 364, then trench_spike crosses 364.
      if (sim.expansionMods !== undefined) {
        sim.expansionMods.bulwarkBaseDamage = 20;
        sim.expansionMods.bulwarkDamagePerAbsorbed = 0.5;
        sim.expansionMods.bulwarkKnockbackRoadUnits = 20;
        sim.expansionMods.trenchSpikeDamage = 120;
      }
      sim.ashers.push(bystander, boss);

      const events = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false });
      const slamIdx = events.findIndex((e) => e.type === 'bulwark_slam');
      const phaseIdx = events.findIndex(
        (e) => e.type === 'boss_phase_change' && e.targetId === boss.id,
      );
      expect(slamIdx).toBeGreaterThanOrEqual(0);
      expect(phaseIdx).toBeGreaterThan(slamIdx);
      expect(boss.y).toBeCloseTo(655, 1);

      const dist = Math.hypot(bystander.x - boss.x, bystander.y - boss.y);
      const minClear = (boss.radius + bystander.radius) * 0.9;
      expect(dist).toBeGreaterThanOrEqual(minClear);
    });
  });

  describe('[R72-HEAD-A] AshtideScene applies #26 getCryoHotFireRateMultExpansion in chamber metrics & net heat/sec', () => {
    it('keeps chamberProgress live, reveals heavy-cadence chamber arc on cryo-slowed ashlance T2, and scales net heat/sec', () => {
      const sim = makeEmptySim(72041, 'ashlance');
      expect(applyUpgradeCard(sim, 'chassis-cryo-inversion-core')).toBe(true);
      sim.turret.throttleTier = 2;
      sim.turret.heat = sim.turret.spec.maxHeat * 0.95; // 95% heat -> cryoFireRateMult = 1 - (0.95 - 0.45) * 10 * 0.06 = 0.70

      const cryoMult = getCryoHotFireRateMultExpansion(sim);
      expect(cryoMult).toBeCloseTo(0.7, 4);

      const { scene, probe } = createSceneProbe(sim);
      try {
        const tierSpec = getThrottleTierSpec(2);
        const expectedFireRate = sim.turret.spec.fireRate * tierSpec.fireRateMult * cryoMult;
        const expectedShotInterval = 1 / expectedFireRate;

        // Fire one shot in sim so fireCooldown is set using the real cryo-slowed rate
        stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
        const initialCd = sim.turret.fireCooldown;
        expect(initialCd).toBeCloseTo(expectedShotInterval, 2);

        // Step 5 ticks (~0.083s into reload): chamberProgress must already advance (> 0.08), NOT stay frozen at 0!
        for (let t = 0; t < 5; t += 1) {
          stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 2 });
        }
        // Keep heat at 95% for crisp analytical comparison
        sim.turret.heat = sim.turret.spec.maxHeat * 0.95;
        const metrics = probe.sampleReticleChamberMetrics();
        expect(metrics.valid).toBe(true);
        expect(metrics.effectiveFireRate).toBeCloseTo(expectedFireRate, 3);
        expect(metrics.shotIntervalSec).toBeCloseTo(expectedShotInterval, 3);
        expect(metrics.heavyCadence).toBe(true);
        expect(metrics.chambering).toBe(true);
        expect(metrics.chamberProgress).toBeGreaterThan(0.08);
        expect(metrics.chamberProgress).toBeLessThan(0.4);

        const netHeatPerSec = probe.computeEffectiveNetHeatPerSec();
        const expectedHeatPerShot = sim.turret.spec.heatPerShot * tierSpec.heatPerShotMult;
        const expectedNetHeatPerSec =
          expectedFireRate * expectedHeatPerShot - sim.turret.spec.coolRate;
        expect(netHeatPerSec).toBeCloseTo(expectedNetHeatPerSec, 2);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('[R72-HEAD-B] AshtideScene marks #39 cinderlet_detonate & #52 trench_spike hits as secondary (hitSecondaryFlags = 1)', () => {
    it('prevents #39 cinderlet_detonate and #52 trench_spike AoE hits from stealing primary Redline hit attribution', () => {
      const sim = makeEmptySim(72051, 'ridgebreaker');
      sim.turret.heat = sim.turret.spec.maxHeat * 0.8;
      sim.turret.inRedlineZone = true;

      const { scene, probe } = createSceneProbe(sim);
      try {
        const spawned: DamageNumberSpawnParams[] = [];
        vi.spyOn(probe.damageNumberPool, 'spawnBatch').mockImplementation((batch) => {
          for (const params of batch) {
            spawned.push({ ...params });
          }
          return 0;
        });

        // Scenario A: Same tick has Redline fire -> #39 cinderlet_detonate hit (before primary hit!) -> primary Redline projectile hit
        const target1 = makeBystander({ id: 301, x: TURRET_X, y: 500 });
        const target2 = makeBystander({ id: 302, x: TURRET_X, y: 420 });
        sim.ashers.push(target1, target2);

        const eventsA: SimEvent[] = [
          {
            type: 'fire',
            tick: 10,
            weaponId: 'ridgebreaker',
            muzzleX: TURRET_X,
            muzzleY: 826,
            angle: -Math.PI / 2,
            heatRatio: 0.8,
            inRedline: true,
            delivery: 'rapid_stream',
          },
          {
            type: 'hit',
            tick: 10,
            targetId: target1.id,
            x: target1.x,
            y: target1.y,
            damage: 25,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 25,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 80,
          },
          {
            type: 'cinderlet_detonate',
            tick: 10,
            mineId: 901,
            x: target1.x,
            y: target1.y + 10,
            radiusPx: 48,
            damage: 25,
            hitCount: 1,
            eventSpan: 1,
          },
          {
            type: 'hit',
            tick: 10,
            targetId: target2.id,
            x: target2.x,
            y: target2.y,
            damage: 60,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 60,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 80,
          },
        ];

        probe.consumeSimEvents(eventsA, false);
        expect(probe.hitSecondaryFlagsScratch[1]).toBe(1);
        expect(probe.hitSecondaryFlagsScratch[3]).toBe(0);
        expect(spawned).toHaveLength(2);
        expect(spawned[0]!.isRedline).toBe(false); // #39 cinderlet blast is secondary, NOT Redline
        expect(spawned[1]!.isRedline).toBe(true); // Primary shot keeps its Redline attribution!

        // Scenario B: #52 trench_spike hits (both explicit eventSpan and synthetic fallback)
        spawned.length = 0;
        const eventsB: SimEvent[] = [
          {
            type: 'fire',
            tick: 11,
            weaponId: 'ridgebreaker',
            muzzleX: TURRET_X,
            muzzleY: 826,
            angle: -Math.PI / 2,
            heatRatio: 0.8,
            inRedline: true,
            delivery: 'rapid_stream',
          },
          {
            type: 'turret_hit',
            tick: 11,
            targetId: target1.id,
            damage: 10,
            remainingHp: 4990,
            sourceX: TURRET_X,
            sourceY: DEFENSE_LINE_Y,
            attackKind: 'breach',
          },
          {
            type: 'hit',
            tick: 11,
            targetId: target1.id,
            x: TURRET_X,
            y: DEFENSE_LINE_Y - 30,
            damage: 40,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 40,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 80,
          },
          {
            type: 'trench_spike',
            tick: 11,
            x: TURRET_X,
            y: DEFENSE_LINE_Y,
            radiusPx: 90,
            damage: 40,
            hitCount: 1,
            eventSpan: 1,
          },
        ];

        probe.consumeSimEvents(eventsB, false);
        expect(probe.hitSecondaryFlagsScratch[2]).toBe(1);
        expect(spawned).toHaveLength(1);
        expect(spawned[0]!.isRedline).toBe(false);

        // Synthetic fallback (eventSpan omitted) for both cinderlet_detonate & trench_spike
        spawned.length = 0;
        const eventsC: SimEvent[] = [
          {
            type: 'hit',
            tick: 12,
            targetId: target1.id,
            x: target1.x,
            y: target1.y,
            damage: 25,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 25,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 80,
          },
          {
            type: 'cinderlet_detonate',
            tick: 12,
            mineId: 902,
            x: target1.x,
            y: target1.y + 10,
            radiusPx: 48,
            damage: 25,
            hitCount: 1,
          },
          {
            type: 'hit',
            tick: 12,
            targetId: target2.id,
            x: TURRET_X,
            y: DEFENSE_LINE_Y - 30,
            damage: 40,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 40,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 80,
          },
          {
            type: 'trench_spike',
            tick: 12,
            x: TURRET_X,
            y: DEFENSE_LINE_Y,
            radiusPx: 90,
            damage: 40,
            hitCount: 1,
          },
        ];
        probe.consumeSimEvents(eventsC, false);
        expect(probe.hitSecondaryFlagsScratch[0]).toBe(1);
        expect(probe.hitSecondaryFlagsScratch[2]).toBe(1);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('[NEW-AUD-1] AshtideScene mirrors computeSurvivalFireRateMult (#53 invuln fire-rate boost & 2.5x survival cap) in chamber metrics & net heat/sec', () => {
    it('reflects #53 Emergency Bulkhead invuln fire-rate boost and enforces the 2.5x survival fire-rate cap in reticle chamber metrics & HUD net heat/sec', () => {
      // Scenario A: #53 Emergency Bulkhead invuln window active at full HP -> boost must apply in both reticle chamber & HUD net heat/sec
      const simA = makeEmptySim(72061, 'ashlance');
      expect(applyUpgradeCard(simA, 'survival-emergency-bulkhead')).toBe(true);
      simA.turret.throttleTier = 1;
      simA.hp = simA.maxHp; // missingTenPct = 0, so only bulkhead invuln mult applies
      simA.expansionMods!.bulkheadInvulnTicksLeft = 90;
      simA.expansionMods!.bulkheadCoolPenaltyActive = true;

      const tierSpecA = getThrottleTierSpec(1);
      const expectedSurvMultA = computeSurvivalFireRateMult(simA, 0);
      expect(expectedSurvMultA).toBeGreaterThan(1.2);
      const expectedFireRateA = simA.turret.spec.fireRate * tierSpecA.fireRateMult * expectedSurvMultA;
      const expectedShotIntervalA = 1 / expectedFireRateA;

      const { scene: sceneA, probe: probeA } = createSceneProbe(simA);
      try {
        // Fire one shot in sim to verify reticle matches real sim reload cadence
        stepSim(simA, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 1 });
        expect(simA.turret.fireCooldown).toBeCloseTo(expectedShotIntervalA, 2);

        const metricsA = probeA.sampleReticleChamberMetrics();
        expect(metricsA.valid).toBe(true);
        expect(metricsA.effectiveFireRate).toBeCloseTo(expectedFireRateA, 3);
        expect(metricsA.shotIntervalSec).toBeCloseTo(expectedShotIntervalA, 3);

        const expectedNetHeatA =
          expectedFireRateA * (simA.turret.spec.heatPerShot * tierSpecA.heatPerShotMult) -
          simA.turret.spec.coolRate * computeExpansionPassiveCoolMult(simA);
        expect(probeA.computeEffectiveNetHeatPerSec()).toBeCloseTo(expectedNetHeatA, 2);
      } finally {
        sceneA.events.emit('shutdown');
      }

      // Scenario B: #14 Adrenaline + #53 Emergency Bulkhead at 1 HP -> uncapped product exceeds 2.5x, must clamp to 2.5x cap!
      const simB = makeEmptySim(72062, 'ridgebreaker');
      expect(applyUpgradeCard(simB, 'survival-redline-adrenaline')).toBe(true);
      expect(applyUpgradeCard(simB, 'survival-emergency-bulkhead')).toBe(true);
      simB.cardMods.missingHpFireRatePer10Pct = 0.25; // at ~9.98 missingTenPct -> 1 + 2.495 = 3.495 uncapped, x1.25 = 4.37 -> capped at 2.5
      simB.hp = 1;
      simB.turret.throttleTier = 1;
      simB.expansionMods!.bulkheadInvulnTicksLeft = 90;
      simB.expansionMods!.bulkheadCoolPenaltyActive = true;

      const missingTenPctB = ((simB.maxHp - simB.hp) / simB.maxHp) * 10;
      expect(computeSurvivalFireRateMult(simB, missingTenPctB)).toBeCloseTo(2.5, 6);
      const tierSpecB = getThrottleTierSpec(1);
      const expectedFireRateB = simB.turret.spec.fireRate * tierSpecB.fireRateMult * 2.5;
      const missingHeatBonusB = simB.cardMods.missingHpHeatPer10Pct;
      const expectedHeatPerShotB =
        simB.turret.spec.heatPerShot * tierSpecB.heatPerShotMult * (1 + missingTenPctB * missingHeatBonusB);
      const expectedNetHeatB =
        expectedFireRateB * expectedHeatPerShotB -
        simB.turret.spec.coolRate * computeExpansionPassiveCoolMult(simB);

      const { scene: sceneB, probe: probeB } = createSceneProbe(simB);
      try {
        const metricsB = probeB.sampleReticleChamberMetrics();
        expect(metricsB.valid).toBe(true);
        expect(metricsB.effectiveFireRate).toBeCloseTo(expectedFireRateB, 3);
        expect(probeB.computeEffectiveNetHeatPerSec()).toBeCloseTo(expectedNetHeatB, 2);
      } finally {
        sceneB.events.emit('shutdown');
      }
    });
  });

  describe('[R10-AUD-2] AshtideScene computeEffectiveNetHeatPerSec mirrors Tide 20 Ashencrown Law 1 (0.82x cool) and Law 3 (1.18x heat)', () => {
    it('prevents sign-inverted cooling HUD arrow on cinderlob + 2x cooling-fins under Ashencrown P1 thermal_suppression & P3 redline_brinkmanship', () => {
      const makeAshencrownSim = (seed: number, formIndex: 1 | 2 | 3): SimState => {
        const sim = makeEmptySim(seed, 'cinderlob');
        sim.tide = 20;
        sim.turret.throttleTier = 1;
        // Cooling headroom (+25%) so Tier-1 cinderlob net-cools normally (-0.9/s) yet net-heats under Law 1 (0.82x cool) & Law 3 (1.18x heat)
        sim.cardMods.tuningCoolRateBonus = 0.25;
        sim.ashers.push({
          id: 9201,
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          name: '终烬执潮者',
          archetype: 'warden',
          x: TURRET_X,
          y: 360,
          vx: 0,
          vy: 0,
          radius: 51,
          hp: 4000,
          maxHp: 7200,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.4,
          speed: 18,
          contactDamage: 20,
          reward: 0,
          isBoss: true,
          formIndex,
          entranceComplete: true,
          hitFlashMs: 0,
        });
        return sim;
      };

      // Phase 2 (no thermal law): cinderlob + 2x cooling-fins net-cools in Tier 1 (< 0)
      const simP2 = makeAshencrownSim(72072, 2);
      const spec = simP2.turret.spec;
      const baseGross = spec.fireRate * spec.heatPerShot;
      const baseCool = spec.coolRate * (1 + simP2.cardMods.tuningCoolRateBonus);
      const { scene: sceneP2, probe: probeP2 } = createSceneProbe(simP2);
      try {
        const netP2 = probeP2.computeEffectiveNetHeatPerSec();
        expect(netP2).toBeCloseTo(baseGross - baseCool, 2);
        expect(netP2).toBeLessThan(0);
      } finally {
        sceneP2.events.emit('shutdown');
      }

      // Phase 1 (thermal_suppression, 0.82x cool): real sim net heat is POSITIVE (heating up, NOT cooling!)
      const simP1 = makeAshencrownSim(72071, 1);
      const { scene: sceneP1, probe: probeP1 } = createSceneProbe(simP1);
      try {
        const netP1 = probeP1.computeEffectiveNetHeatPerSec();
        const expectedP1 = baseGross - baseCool * 0.82;
        expect(expectedP1).toBeGreaterThan(0);
        expect(netP1, '[R10-AUD-2] P1 thermal_suppression must report positive net heat/sec (no inverted cooling arrow)').toBeCloseTo(
          expectedP1,
          2,
        );
        expect(netP1).toBeGreaterThan(0);
      } finally {
        sceneP1.events.emit('shutdown');
      }

      // Phase 3 (redline_brinkmanship, 1.18x heatPerShot): real sim net heat is POSITIVE (heating up, NOT cooling!)
      const simP3 = makeAshencrownSim(72073, 3);
      const { scene: sceneP3, probe: probeP3 } = createSceneProbe(simP3);
      try {
        const netP3 = probeP3.computeEffectiveNetHeatPerSec();
        const expectedP3 = baseGross * 1.18 - baseCool;
        expect(expectedP3).toBeGreaterThan(0);
        expect(netP3, '[R10-AUD-2] P3 redline_brinkmanship must report positive net heat/sec (no inverted cooling arrow)').toBeCloseTo(
          expectedP3,
          2,
        );
        expect(netP3).toBeGreaterThan(0);
      } finally {
        sceneP3.events.emit('shutdown');
      }
    });
  });

  describe('[R11-AUD-4] AshtideScene isTurretInCryoInversionBand honors #24 Furnace Overpressure redline suppression', () => {
    it('returns false when #26 Cryo Inversion [10%, 30%] is suppressed by #24 Tier-3 or armed furnace stacks, and true when unsuppressed', () => {
      const sim = makeEmptySim(72081, 'ashlance');
      expect(applyUpgradeCard(sim, 'chassis-cryo-inversion-core')).toBe(true);
      // Note: #26 and #24 conflict in normal draft; set synthetic flag to verify Scene parity with sampleReticleThermalMetrics & sim
      sim.expansionMods!.hasFurnaceOverpressure = true;
      sim.turret.heat = sim.turret.spec.maxHeat * 0.2; // squarely inside [10%, 30%] Cryo band

      const { scene, probe } = createSceneProbe(sim);
      try {
        // Unsuppressed Tier 1 with 0 stacks -> Cryo band active
        sim.turret.throttleTier = 1;
        sim.expansionMods!.furnaceOverpressureArmed = false;
        sim.expansionMods!.furnaceStacks = 0;
        expect(probe.sampleReticleThermalMetrics().redlineSuppressed).toBe(false);
        expect(probe.isTurretInCryoInversionBand()).toBe(true);

        // Suppressed via Tier 3 -> Cryo halo must turn OFF to match sim.turret.inRedlineZone === false
        sim.turret.throttleTier = 3;
        expect(probe.sampleReticleThermalMetrics().redlineSuppressed).toBe(true);
        expect(
          probe.isTurretInCryoInversionBand(),
          '[R11-AUD-4] #24 Tier-3 suppression must disable isTurretInCryoInversionBand',
        ).toBe(false);

        // Suppressed via armed furnace stacks at Tier 1 -> Cryo halo must turn OFF
        sim.turret.throttleTier = 1;
        sim.expansionMods!.furnaceOverpressureArmed = true;
        sim.expansionMods!.furnaceStacks = 2;
        expect(probe.sampleReticleThermalMetrics().redlineSuppressed).toBe(true);
        expect(
          probe.isTurretInCryoInversionBand(),
          '[R11-AUD-4] #24 armed furnace stacks must disable isTurretInCryoInversionBand',
        ).toBe(false);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });
});
