import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  type AccessibilitySettings,
  type DamageNumberPool,
  type HitFlashController,
  type RenderBossAbilityEvent,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  TURRET_X,
  computeTidebringerChargeInterruptThreshold,
  createSimState,
  makeWardenSpec,
  stepSim,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';
import {
  ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  maybeTriggerTidebringerChargeInterrupt,
} from '../src/sim/tidebringer.ts';
import { BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO } from '../src/sim/tide.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (WebGL + Canvas2D + orphan fillStyle tracking)
// ---------------------------------------------------------------------------

interface DrawOp {
  op: 'rect' | 'tri' | 'poly' | 'strokeRect' | 'strokePath';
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
  minY?: number;
  maxY?: number;
  minX?: number;
  maxX?: number;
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
    private pathMinX = Infinity;
    private pathMaxX = -Infinity;
    private pathMinY = Infinity;
    private pathMaxY = -Infinity;
    private pathPts = 0;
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
            minX: Math.min(x0, x1, x2),
            maxX: Math.max(x0, x1, x2),
            minY: Math.min(y0, y1, y2),
            maxY: Math.max(y0, y1, y2),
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
      this.pathMinX = Infinity;
      this.pathMaxX = -Infinity;
      this.pathMinY = Infinity;
      this.pathMaxY = -Infinity;
      this.pathPts = 0;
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
        minX: x,
        maxX: x + w,
        minY: y,
        maxY: y + h,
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
    public beginPath(): this {
      this.pathMinX = Infinity;
      this.pathMaxX = -Infinity;
      this.pathMinY = Infinity;
      this.pathMaxY = -Infinity;
      this.pathPts = 0;
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.pathMinX = Math.min(this.pathMinX, x);
      this.pathMaxX = Math.max(this.pathMaxX, x);
      this.pathMinY = Math.min(this.pathMinY, y);
      this.pathMaxY = Math.max(this.pathMaxY, y);
      this.pathPts += 1;
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.pathMinX = Math.min(this.pathMinX, x);
      this.pathMaxX = Math.max(this.pathMaxX, x);
      this.pathMinY = Math.min(this.pathMinY, y);
      this.pathMaxY = Math.max(this.pathMaxY, y);
      this.pathPts += 1;
      return this;
    }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCount += 1;
      this.ops.push({
        op: 'strokePath',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
        lineWidth: this.lastLineWidth,
        minX: this.pathMinX,
        maxX: this.pathMaxX,
        minY: this.pathMinY,
        maxY: this.pathMaxY,
      });
      return this;
    }
    public fillPath(): this {
      this.pendingFillStyle = false;
      if (this.pathPts > 0) {
        this.ops.push({
          op: 'poly',
          color: this.lastFillColor,
          alpha: this.lastFillAlpha,
          minX: this.pathMinX,
          maxX: this.pathMaxX,
          minY: this.pathMinY,
          maxY: this.pathMaxY,
        });
      }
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

import { AshtideScene, BOSS_RING_BACKING_COLOR } from '../src/game/AshtideScene.ts';

interface HpTrailEntry {
  ratio: number;
  holdMs: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  worldGfx: InstanceType<typeof MockGraphics>;
  damageNumberPool: DamageNumberPool;
  hitFlashController: HitFlashController;
  hpTrailMap: Map<number, HpTrailEntry>;
  freshHpTrailIdsScratch: Set<number>;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  visualTimeMs: number;
  capturePreStepAsherSnapshots: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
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
  s.bossBarBoundsApplied = true;
  s.bossLawBadgeVisible = false;
  s.visualTimeMs = 4000;
  return { scene, s };
}

function clearFx(s: SceneInternals): void {
  s.damageNumberPool.clear();
  s.hitFlashController.reset();
  s.hpTrailMap.clear();
  s.freshHpTrailIdsScratch.clear();
}

function makeAshencrown(overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
  return {
    id: 69001,
    kind: 'tidebringer-ashencrown',
    name: def.name,
    archetype: 'warden',
    isBoss: true,
    tidebringerId: 'tidebringer-ashencrown',
    formIndex: 2,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 0,
    radius: 46,
    hp: 4600,
    maxHp: 7200,
    shield: 0,
    maxShield: 720,
    armor: 4,
    hardness: 0.35,
    speed: 22,
    contactDamage: 24,
    kbResist: 0.9,
    reward: 0,
    hitFlashMs: 0,
    enraged: false,
    telegraphKind: null,
    telegraphTicksLeft: 0,
    telegraphTotalTicks: 0,
    telegraphDamageTaken: 0,
    telegraphShieldDamageTaken: 0,
    chargeInterruptStaggerTicks: 0,
    chargeInterruptThresholdRatio: 0.03,
    ...overrides,
  };
}

function makeVeilcaster(overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
  return {
    id: 69002,
    kind: 'tidebringer-veilcaster',
    name: def.name,
    archetype: 'warden',
    isBoss: true,
    tidebringerId: 'tidebringer-veilcaster',
    formIndex: 2,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    x: TURRET_X,
    y: 350,
    vx: 0,
    vy: 0,
    radius: 38,
    hp: 700,
    maxHp: 1140,
    shield: 0,
    maxShield: 114,
    armor: 3,
    hardness: 0.2,
    speed: 26,
    contactDamage: 16,
    kbResist: 0.85,
    reward: 0,
    hitFlashMs: 0,
    enraged: false,
    telegraphKind: null,
    telegraphTicksLeft: 0,
    telegraphTotalTicks: 0,
    telegraphDamageTaken: 0,
    telegraphShieldDamageTaken: 0,
    chargeInterruptStaggerTicks: 0,
    chargeInterruptThresholdRatio: 0.04,
    ...overrides,
  };
}

function setupPhaseBoss(
  tide: 10 | 20 | 40,
  formIndex: 2 | 3,
  seed: number,
): { state: SimState; boss: Asher } {
  const tideProvider = (t: number): TideConfig => ({
    tide: t === 1 ? tide : t,
    name: `R69 T${tide} Solo`,
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(tide),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [HIGHWAY_LANES[2]!],
      },
    ],
  });
  const state = createSimState(seed, {
    totalTides: Math.max(20, tide),
    enableUpgrades: false,
    maxHp: 5000,
    tideProvider,
  });
  state.tide = tide;
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error(`Expected Tidebringer for tide ${tide}`);
  }
  boss.x = TURRET_X;
  boss.y = 320;
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  if (formIndex > 1 && boss.tidebringerId !== undefined) {
    const def = TIDEBRINGER_BY_ID[boss.tidebringerId];
    if (def) {
      transitionTidebringerPhase(state, boss, def, def.phases[formIndex - 1]!, [], {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      });
    }
  }
  return { state, boss };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. [R69 #1 · P1 · Class 5] Decoupled Spillover Ramp (Zero Collapsed Cliff)
// ---------------------------------------------------------------------------

describe('[R69 #1 · P1 · Class 5] Decoupled Charge-Interrupt Spillover Ramp (rampStart = 0.5 * damageThreshold)', () => {
  it('eliminates T20 P3 lunge_surge d=323->324 cliff (377->379 HP), inverse-reward cliff (S_0=323 vs 324), and [163..323] pure-shield-break dead zone while preserving R41-F1', () => {
    const runT20P3Lunge = (
      prevShield: number,
      dmg: number,
      seedOffset: number,
    ): { hpBackfire: number; backfireHpDamage: number | undefined; counterplayBreak: boolean | undefined } => {
      const { state, boss } = setupPhaseBoss(20, 3, 69100 + seedOffset);
      boss.hp = 2000;
      boss.maxShield = 864;
      boss.shield = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      const evs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(state, boss, prevShield, dmg, evs)).toBe(true);
      const intrEv = evs[0] as BossAbilityEvent;
      return {
        hpBackfire: 2000 - boss.hp,
        backfireHpDamage: intrEv.backfireHpDamage,
        counterplayBreak: intrEv.counterplayBreak,
      };
    };

    const targetShield = Math.round(864 * ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO); // 518
    expect(targetShield).toBe(518);
    expect(ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO).toBe(0.14);

    // 1A. Collapsed ramp cliff at S_0 = 323, d = 323 -> 324: was 0 -> 379 HP, now 377 -> 379 HP (delta 2 HP)
    const s323At323 = runT20P3Lunge(323, 323, 3230);
    const s323At324 = runT20P3Lunge(323, 324, 3231);
    expect(s323At323.hpBackfire, 'T20 P3 S_0=323 d=323 must yield exact 377 HP (not 0 HP cliff)').toBe(377);
    expect(s323At323.backfireHpDamage).toBe(377);
    expect(s323At323.counterplayBreak).toBe(true);
    expect(s323At324.hpBackfire, 'T20 P3 S_0=323 d=324 yields exact 379 HP').toBe(379);
    expect(s323At324.hpBackfire - s323At323.hpBackfire, 'd=323->324 delta === 2 HP').toBe(2);

    // 1B. Inverse-reward cliff eliminated: pure shield break S_0=323 (d=323) vs S_0=324 (d=324)
    const s324At324 = runT20P3Lunge(324, 324, 3240);
    expect(s324At324.hpBackfire, 'T20 P3 S_0=324 d=324 yields exact 378 HP').toBe(378);
    expect(
      Math.abs(s324At324.hpBackfire - s323At323.hpBackfire),
      'pure break S_0=323 vs S_0=324 bounded delta <= 2 HP (eliminates 0 -> 378 inverse-reward cliff)',
    ).toBeLessThanOrEqual(2);

    // 1C. Pure-shield-break [163..323] dead zone eliminated, R41-F1 [65..162] -> 0 HP preserved
    let prevPureHp = 0;
    for (let s = 65; s <= 324; s += 1) {
      const res = runT20P3Lunge(s, s, 4000 + s);
      if (s <= 162) {
        expect(res.hpBackfire, `R41-F1 pure break s=${s} <= 162 must remain 0 HP`).toBe(0);
        expect(res.counterplayBreak, `R41-F1 pure break s=${s} <= 162 omits counterplayBreak`).toBeUndefined();
      } else {
        expect(res.hpBackfire, `pure break s=${s} in [163..324] must grant >0 spillover HP (no dead zone)`).toBeGreaterThan(0);
        expect(res.counterplayBreak).toBe(true);
        expect(
          Math.abs(res.hpBackfire - prevPureHp),
          `pure break s=${s - 1}->${s} continuous delta <= 8 HP`,
        ).toBeLessThanOrEqual(8);
      }
      prevPureHp = res.hpBackfire;
    }

    // 1D. Fixed prevShield = 220 sweep across d = 220..340 is monotonic and smooth (no cliff at 323->324)
    let prev220 = 0;
    for (let d = 220; d <= 340; d += 1) {
      const res = runT20P3Lunge(220, d, 5000 + d);
      expect(res.hpBackfire, `S_0=220 d=${d} monotonic`).toBeGreaterThanOrEqual(prev220);
      if (d > 220) {
        expect(res.hpBackfire - prev220, `S_0=220 d=${d - 1}->${d} delta <= 6 HP`).toBeLessThanOrEqual(6);
      }
      prev220 = res.hpBackfire;
    }
  });

  it('eliminates Endless T40 P3 lunge_surge 0 -> ~2,520+ HP cliff AND T20 P2 / T10 Veilcaster P2 ranged_barrage collapsed ramps while preserving R41-F1', () => {
    // 1E. Endless T40 Ashencrown P3 lunge_surge at prevShield = threshold - 1, d = threshold - 1 -> threshold
    {
      const probe = setupPhaseBoss(40, 3, 69200);
      const thresholdT40 = computeTidebringerChargeInterruptThreshold(probe.boss.maxHp, 0.045, true, 40);
      const sHigh = Math.floor(thresholdT40) - 1;
      const runT40 = (prevShield: number, dmg: number, offset: number): number => {
        const { state, boss } = setupPhaseBoss(40, 3, 69200 + offset);
        const startHp = Math.max(8000, Math.round(boss.maxHp * 0.4));
        boss.hp = startHp;
        boss.shield = 0;
        boss.telegraphKind = 'lunge_surge';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 75;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, prevShield, dmg, evs)).toBe(true);
        return startHp - boss.hp;
      };
      const below = runT40(sHigh, sHigh, 1);
      const atThresh = runT40(sHigh, Math.ceil(thresholdT40), 2);
      const pureAtThresh = runT40(Math.ceil(thresholdT40), Math.ceil(thresholdT40), 3);
      const maxStepPerDmg = Math.ceil((probe.boss.maxHp * 0.14) / (thresholdT40 * 0.5)) + 4;
      expect(below, 'Endless T40 P3 S_0=T-1 d=T-1 must not collapse to 0 HP').toBeGreaterThan(1500);
      expect(
        atThresh - below,
        `Endless T40 P3 S_0=${sHigh} d=${sHigh}->${Math.ceil(thresholdT40)} smooth delta <= ${maxStepPerDmg} HP`,
      ).toBeLessThanOrEqual(maxStepPerDmg);
      expect(
        Math.abs(pureAtThresh - below),
        'Endless T40 P3 pure break S_0=T-1 vs S_0=T has zero inverse-reward cliff',
      ).toBeLessThanOrEqual(maxStepPerDmg);
    }

    // 1F. T20 Ashencrown P2 ranged_barrage: S_0=150 pure break grants >0 HP (was 0 HP dead zone) & R41-F1 (44, 47) stays 0 HP
    {
      const runT20P2Barrage = (
        prevShield: number,
        dmg: number,
        offset: number,
      ): { hpBackfire: number; counterplayBreak: boolean | undefined } => {
        const { state, boss } = setupPhaseBoss(20, 2, 69300 + offset);
        boss.hp = 4000;
        boss.maxShield = 720;
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 90;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, prevShield, dmg, evs)).toBe(true);
        return {
          hpBackfire: 4000 - boss.hp,
          counterplayBreak: (evs[0] as BossAbilityEvent).counterplayBreak,
        };
      };

      const targetBarrageShield = Math.round(720 * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO); // 216
      const s150Pure = runT20P2Barrage(150, 150, 1);
      const expected150 = Math.round(
        7200 *
          BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO *
          ((targetBarrageShield - 150) / targetBarrageShield) *
          ((150 - 108) / 108),
      );
      expect(s150Pure.hpBackfire, 'T20 P2 barrage S_0=150 d=150 exits dead zone').toBe(expected150);
      expect(s150Pure.hpBackfire).toBeGreaterThan(0);
      expect(s150Pure.counterplayBreak).toBe(true);

      const s150At215 = runT20P2Barrage(150, 215, 2);
      const s150At216 = runT20P2Barrage(150, 216, 3);
      expect(s150At216.hpBackfire - s150At215.hpBackfire, 'T20 P2 barrage S_0=150 d=215->216 delta <= 2 HP').toBeLessThanOrEqual(2);

      // R41-F1 preserved: prevShield=44, d=47 <= 108 -> 0 HP & counterplayBreak = undefined
      const r41 = runT20P2Barrage(44, 47, 4);
      expect(r41.hpBackfire).toBe(0);
      expect(r41.counterplayBreak).toBeUndefined();
    }

    // 1G. T10 Veilcaster P2 ranged_barrage: S_0=30 pure break exits dead zone (threshold=46, rampStart=23, targetShield=34)
    {
      const runVeilP2 = (prevShield: number, dmg: number, offset: number): number => {
        const { state, boss } = setupPhaseBoss(10, 2, 69400 + offset);
        boss.hp = 700;
        boss.maxShield = 114;
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 30;
        boss.telegraphTotalTicks = 57;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, prevShield, dmg, evs)).toBe(true);
        return 700 - boss.hp;
      };
      expect(runVeilP2(30, 30, 1), 'Veilcaster P2 barrage S_0=30 d=30 exits dead zone').toBeGreaterThan(0);
      expect(
        runVeilP2(30, 46, 2) - runVeilP2(30, 45, 3),
        'Veilcaster P2 barrage S_0=30 d=45->46 smooth delta <= 2 HP',
      ).toBeLessThanOrEqual(2);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. [R69 #2 · P1 · Class 2 & 5] Wire charge_interrupt backfireHpDamage Payoff
// ---------------------------------------------------------------------------

describe('[R69 #2 · P1 · Class 2 & 5] charge_interrupt wires hitFlashController, hpTrailMap, and Boss backfire damage popup + RenderBossAbilityEvent contract', () => {
  it('declares optional backfireHpDamage on RenderBossAbilityEvent contract', () => {
    const ev: RenderBossAbilityEvent = {
      type: 'boss_ability',
      targetId: '69001',
      kind: 'tidebringer-ashencrown',
      abilityKind: 'charge_interrupt',
      phase: 'trigger',
      x: TURRET_X,
      y: 360,
      value: 1332,
      backfireShieldDamage: 120,
      backfireHpDamage: 1008,
      counterplayBreak: true,
    };
    expect(ev.backfireHpDamage).toBe(1008);
  });

  it('triggers hitFlashController, updates hpTrailMap (fresh, fresh-same-tick, and stale), and emits Boss backfire popup for bare-core HP, shield-only, and combined spillover interrupts', () => {
    const { s } = mountScene();

    // 2A. T20 Ashencrown P3 bare-core lunge_surge interrupt (1,008 HP backfire, fresh trail)
    const bossP3 = makeAshencrown({
      id: 69201,
      formIndex: 3,
      x: TURRET_X,
      y: 380,
      hp: 2000,
      maxHp: 7200,
      shield: 0,
      maxShield: 864,
      radius: 34, // computeBossVisualRadius(34) = 53
      hardness: 0.42,
      telegraphKind: 'lunge_surge',
    });
    s.sim.ashers = [bossP3];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    bossP3.hp = 2000 - 1008;
    bossP3.telegraphKind = null;

    const capturedRadii: number[] = [];
    const spawnBatchSpy = vi.spyOn(s.damageNumberPool, 'spawnBatch').mockImplementation((batch, defer) => {
      for (const item of batch) {
        if (item.entityRadius !== undefined) capturedRadii.push(item.entityRadius);
      }
      return (Object.getPrototypeOf(s.damageNumberPool) as DamageNumberPool).spawnBatch.call(
        s.damageNumberPool,
        batch,
        defer,
      );
    });
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1201,
        targetId: bossP3.id,
        kind: bossP3.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossP3.x,
        y: bossP3.y,
        value: 1332,
        backfireHpDamage: 1008,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    spawnBatchSpy.mockRestore();

    expect(
      s.hitFlashController.getFlashState(String(bossP3.id), DEFAULT_ACCESSIBILITY).active,
      'P3 bare-core charge_interrupt triggers hitFlashController',
    ).toBe(true);
    const trailP3 = s.hpTrailMap.get(bossP3.id);
    expect(trailP3, 'P3 bare-core charge_interrupt creates fresh hpTrailMap entry').toBeDefined();
    expect(trailP3!.ratio).toBeCloseTo(2000 / 7200, 6);
    expect(trailP3!.holdMs).toBeGreaterThan(0);

    const popupsP3 = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossP3.id));
    expect(popupsP3.length, 'P3 bare-core charge_interrupt spawns 1 Boss backfire popup').toBe(1);
    expect(popupsP3[0]!.damage).toBe(1008);
    expect(capturedRadii).toEqual([computeBossVisualRadius(34)]);

    // 2B. Same-tick fresh-trail accumulation (triggering bullet hit 100 HP + bare-core 252 HP backfire on P2 barrage)
    const bossP2 = makeAshencrown({
      id: 69202,
      formIndex: 2,
      x: TURRET_X,
      y: 360,
      hp: 4500,
      maxHp: 7200,
      shield: 0,
      maxShield: 720,
      telegraphKind: 'ranged_barrage',
    });
    s.sim.ashers = [bossP2];
    s.capturePreStepAsherSnapshots();
    clearFx(s);
    // Direct hit drained 100 HP (4500 -> 4400) and charge_interrupt drained 252 HP (4400 -> 4148) on the same tick
    bossP2.hp = 4148;
    bossP2.telegraphKind = null;

    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 1202,
        targetId: bossP2.id,
        x: bossP2.x,
        y: bossP2.y,
        damage: 100,
        hpDamage: 100,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        angle: -Math.PI / 2,
        hardness: bossP2.hardness,
        flashMs: 40,
        piercedCount: 0,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1202,
        targetId: bossP2.id,
        kind: bossP2.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossP2.x,
        y: bossP2.y,
        value: 468,
        backfireHpDamage: 252,
        counterplayBreak: true,
      } as SimEvent,
    ]);

    const trailP2 = s.hpTrailMap.get(bossP2.id);
    expect(trailP2).toBeDefined();
    expect(trailP2!.ratio, 'same-tick fresh trail accumulates +backfireHpDamage/maxHp').toBeCloseTo(
      (4148 + 100 + 252) / 7200,
      6,
    );
    expect(trailP2!.holdMs).toBeGreaterThan(40);
    const popupsP2 = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossP2.id));
    expect(popupsP2.map((p) => p.damage)).toContain(252);

    // 2C. Stale pre-existing trail refreshes holdMs WITHOUT inflating trail.ratio
    clearFx(s);
    s.hpTrailMap.set(bossP2.id, { ratio: 0.72, holdMs: 25 });
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1203,
        targetId: bossP2.id,
        kind: bossP2.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossP2.x,
        y: bossP2.y,
        value: 468,
        backfireHpDamage: 252,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(s.hpTrailMap.get(bossP2.id)!.ratio, 'stale trail ratio preserved').toBeCloseTo(0.72, 6);
    expect(s.hpTrailMap.get(bossP2.id)!.holdMs, 'stale trail holdMs refreshed').toBeGreaterThan(25);

    // 2D. Shield-only charge_interrupt (backfireShieldDamage: 216, no backfireHpDamage): hitFlash + popup 216, NO hpTrailMap entry
    const bossShieldOnly = makeAshencrown({
      id: 69203,
      formIndex: 2,
      hp: 4600,
      maxHp: 7200,
      shield: 504,
      maxShield: 720,
      telegraphKind: 'ranged_barrage',
    });
    s.sim.ashers = [bossShieldOnly];
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1204,
        targetId: bossShieldOnly.id,
        kind: bossShieldOnly.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossShieldOnly.x,
        y: bossShieldOnly.y,
        value: 216,
        backfireShieldDamage: 216,
      } as SimEvent,
    ]);
    expect(
      s.hitFlashController.getFlashState(String(bossShieldOnly.id), DEFAULT_ACCESSIBILITY).active,
      'shield-only charge_interrupt triggers hitFlashController',
    ).toBe(true);
    expect(s.hpTrailMap.has(bossShieldOnly.id), 'shield-only charge_interrupt does NOT create hpTrailMap entry').toBe(false);
    const popupsShield = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossShieldOnly.id));
    expect(popupsShield.length).toBe(1);
    expect(popupsShield[0]!.damage).toBe(216);

    // 2E. Combined spillover (backfireShieldDamage: 120 + backfireHpDamage: 774 = 894 popup, hpTrail uses ONLY 774 HP)
    const bossSpill = makeAshencrown({
      id: 69204,
      formIndex: 3,
      hp: 2000 - 774,
      maxHp: 7200,
      shield: 0,
      maxShield: 864,
      telegraphKind: 'lunge_surge',
    });
    s.sim.ashers = [bossSpill];
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1205,
        targetId: bossSpill.id,
        kind: bossSpill.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: bossSpill.x,
        y: bossSpill.y,
        value: 1124,
        backfireShieldDamage: 120,
        backfireHpDamage: 774,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(s.hitFlashController.getFlashState(String(bossSpill.id), DEFAULT_ACCESSIBILITY).active).toBe(true);
    expect(s.hpTrailMap.get(bossSpill.id)!.ratio, 'combined spillover hpTrail reflects ONLY rawBackfireHp (774)').toBeCloseTo(
      2000 / 7200,
      6,
    );
    const popupsSpill = s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(bossSpill.id));
    expect(popupsSpill.length).toBe(1);
    expect(popupsSpill[0]!.damage).toBe(894);
  });

  it('guards against zero/non-finite backfire, dead Boss flash/trail, and non-combat popup leakage', () => {
    const { s } = mountScene();
    const boss = makeAshencrown({ id: 69210, formIndex: 2, hp: 4000, maxHp: 7200 });
    s.sim.ashers = [boss];
    clearFx(s);

    // Zero backfire & non-finite payloads -> 0 flash, 0 trail, 0 popup
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1210,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 216,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1210,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 216,
        backfireShieldDamage: Number.NaN,
        backfireHpDamage: -250,
      } as SimEvent,
    ]);
    expect(s.hitFlashController.getFlashState(String(boss.id), DEFAULT_ACCESSIBILITY).active).toBe(false);
    expect(s.hpTrailMap.has(boss.id)).toBe(false);
    expect(s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(boss.id)).length).toBe(0);

    // Killed Boss in same batch -> never flashes or creates HP trail
    clearFx(s);
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1211,
        targetId: boss.id,
        x: boss.x,
        y: boss.y,
        radius: boss.radius,
        kind: boss.kind,
        isBoss: true,
        overkillDamage: 50,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 1211,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 500,
        backfireHpDamage: 252,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(s.hitFlashController.getFlashState(String(boss.id), DEFAULT_ACCESSIBILITY).active).toBe(false);
    expect(s.hpTrailMap.has(boss.id)).toBe(false);

    // Non-combat phase -> suppresses backfire popup
    clearFx(s);
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 1212,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 500,
        backfireHpDamage: 252,
        counterplayBreak: true,
      } as SimEvent,
    ]);
    expect(s.damageNumberPool.getActiveView().filter((p) => p.targetId === String(boss.id)).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. [R69 #3 · P1 · Class 3] ranged_barrage r + 10 Progress Arc Strict 2-Pass
// ---------------------------------------------------------------------------

describe('[R69 #3 · P1 · Class 3] ranged_barrage r + 10 progress arc + beams + crossbars strict 2-Pass across WebGL & Canvas2D', () => {
  it('emits ALL dark backings (r+10 arc + sightline beams + lock-on crossbars) strictly BEFORE ALL bright foregrounds (r+10 arc + beams + crossbars) with 0 strokePath and 0 orphan fillStyle', () => {
    const { s } = mountScene();
    const cases = [
      {
        label: 'Veilcaster P2 mid-road',
        makeBoss: (ticksLeft: number) =>
          makeVeilcaster({
            id: 69301,
            formIndex: 2,
            x: TURRET_X,
            y: 350,
            shield: 0,
            maxShield: 0,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: ticksLeft,
            telegraphTotalTicks: 50,
          }),
        expectedBeams: 3,
      },
      {
        label: 'Ashencrown P2 mid-road',
        makeBoss: (ticksLeft: number) =>
          makeAshencrown({
            id: 69302,
            formIndex: 2,
            x: TURRET_X,
            y: 360,
            shield: 0,
            maxShield: 720,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: ticksLeft,
            telegraphTotalTicks: 50,
          }),
        expectedBeams: 4,
      },
      {
        label: 'Ashencrown P2 wall-pinned',
        makeBoss: (ticksLeft: number) =>
          makeAshencrown({
            id: 69303,
            formIndex: 2,
            x: TURRET_X,
            y: DEFENSE_LINE_Y - 12,
            shield: 0,
            maxShield: 720,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: ticksLeft,
            telegraphTotalTicks: 50,
          }),
        expectedBeams: 4,
      },
    ] as const;

    for (const enableFastTri of [true, false] as const) {
      const rendererLabel = enableFastTri ? 'WebGL' : 'Canvas2D';
      const primOp = enableFastTri ? 'tri' : 'poly';
      const gfx = new MockGraphics(enableFastTri);

      for (const tc of cases) {
        for (const fi of [0, 0.5, 1.0] as const) {
          for (const ticksLeft of [48, 25, 1] as const) {
            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: fi > 0,
              flashIntensity: fi,
              reducedMotion: false,
            };
            const tag = `${rendererLabel} ${tc.label} fi=${fi} tLeft=${ticksLeft}`;

            // Baseline without telegraph to locate exact insertion point diffStart of the ranged_barrage block
            const baseBoss = tc.makeBoss(ticksLeft);
            baseBoss.telegraphKind = null;
            baseBoss.telegraphTicksLeft = 0;
            baseBoss.telegraphTotalTicks = 0;
            s.sim.ashers = [baseBoss];
            gfx.clear();
            s.drawAsher(gfx, baseBoss, baseBoss.x, baseBoss.y, 1, 'elite');
            const baseOps = gfx.ops.slice();

            const teleBoss = tc.makeBoss(ticksLeft);
            s.sim.ashers = [teleBoss];
            gfx.clear();
            s.drawAsher(gfx, teleBoss, teleBoss.x, teleBoss.y, 1, 'elite');

            if (enableFastTri) {
              expect(gfx.strokePathCount, `${tag}: WebGL zero strokePath`).toBe(0);
            }
            expect(gfx.orphanFillStyleCount, `${tag}: zero orphan fillStyle`).toBe(0);

            let diffStart = 0;
            while (
              diffStart < baseOps.length &&
              diffStart < gfx.ops.length &&
              gfx.ops[diffStart]!.op === baseOps[diffStart]!.op &&
              gfx.ops[diffStart]!.color === baseOps[diffStart]!.color &&
              Math.abs(gfx.ops[diffStart]!.alpha - baseOps[diffStart]!.alpha) < 1e-6 &&
              Math.abs((gfx.ops[diffStart]!.minY ?? 0) - (baseOps[diffStart]!.minY ?? 0)) < 1e-4 &&
              Math.abs((gfx.ops[diffStart]!.maxY ?? 0) - (baseOps[diffStart]!.maxY ?? 0)) < 1e-4
            ) {
              diffStart += 1;
            }

            // Slice starting at exact start of the ranged_barrage block (Pass-0 r+10 arc backing)
            // through the last op belonging to Pass-4 lock-on crossbars (bright color, minY >= DEFENSE_LINE_Y - 16)
            const teleOps = gfx.ops.slice(diffStart);
            let lastCrossbarFgRelIdx = -1;
            for (let i = 0; i < teleOps.length; i += 1) {
              const o = teleOps[i]!;
              if (o.op !== primOp) continue;
              if (
                o.color !== 0x0b0e14 &&
                o.color !== BOSS_RING_BACKING_COLOR &&
                (o.minY ?? 0) >= DEFENSE_LINE_Y - 16 &&
                (o.maxY ?? 0) <= DEFENSE_LINE_Y + 1e-4
              ) {
                lastCrossbarFgRelIdx = i;
              }
            }
            expect(lastCrossbarFgRelIdx, `${tag}: Pass-4 bright crossbars emitted`).toBeGreaterThan(0);

            // Exact ranged_barrage block: [0 .. barrageEndIdx] (Pass-0..2 dark backings + Pass-3 beams + Pass-4 crossbars + Pass-4b r+10 bright arc, stopping strictly before the interrupt prow gauge 0x0b0e14 trough)
            let barrageEndIdx = lastCrossbarFgRelIdx;
            for (let i = lastCrossbarFgRelIdx + 1; i < teleOps.length; i += 1) {
              const o = teleOps[i]!;
              const isDrawable = enableFastTri
                ? o.op === 'tri'
                : o.op === 'poly' || o.op === 'strokePath';
              if (!isDrawable) break;
              if (o.color === 0x0b0e14 || o.color === BOSS_RING_BACKING_COLOR) {
                break;
              }
              barrageEndIdx = i;
            }
            const barrageOps = teleOps.slice(0, barrageEndIdx + 1);
            const darkIndices: number[] = [];
            const brightIndices: number[] = [];
            let arcBackCount = 0;
            let beamBackCount = 0;
            let crossBackCount = 0;
            let arcFgCount = 0;
            let beamFgCount = 0;
            let crossFgCount = 0;

            for (let i = 0; i < barrageOps.length; i += 1) {
              const o = barrageOps[i]!;
              const isDrawable = enableFastTri
                ? o.op === 'tri'
                : o.op === 'poly' || o.op === 'strokePath';
              if (!isDrawable) continue;
              expect(o.maxY ?? 0, `${tag}: zero bleed past defenseLineY`).toBeLessThanOrEqual(
                DEFENSE_LINE_Y + 1e-4,
              );

              if (o.color === 0x0b0e14) {
                darkIndices.push(i);
                beamBackCount += 1;
              } else if (o.color === BOSS_RING_BACKING_COLOR) {
                darkIndices.push(i);
                if ((o.minY ?? 0) >= DEFENSE_LINE_Y - 16) {
                  crossBackCount += 1;
                } else {
                  arcBackCount += 1;
                }
              } else {
                brightIndices.push(i);
                if ((o.minY ?? 0) >= DEFENSE_LINE_Y - 16) {
                  crossFgCount += 1;
                } else if ((o.maxY ?? 0) >= DEFENSE_LINE_Y - 6) {
                  beamFgCount += 1;
                } else {
                  arcFgCount += 1;
                }
              }
            }

            expect(arcBackCount, `${tag}: r+10 arc dark backing present`).toBeGreaterThan(0);
            expect(beamBackCount, `${tag}: sightline beam dark backings present`).toBeGreaterThanOrEqual(
              tc.expectedBeams,
            );
            expect(crossBackCount, `${tag}: crossbar dark backings present`).toBeGreaterThanOrEqual(
              tc.expectedBeams * 2,
            );
            expect(arcFgCount, `${tag}: r+10 arc bright foreground present`).toBeGreaterThan(0);
            expect(beamFgCount, `${tag}: sightline beam bright foregrounds present`).toBeGreaterThanOrEqual(
              tc.expectedBeams,
            );
            expect(crossFgCount, `${tag}: crossbar bright foregrounds present`).toBeGreaterThanOrEqual(
              tc.expectedBeams * 2,
            );

            const lastDarkIdx = Math.max(...darkIndices);
            const firstBrightIdx = Math.min(...brightIndices);
            expect(
              lastDarkIdx,
              `${tag}: STRICT 2-Pass violated — lastDarkIdx (${lastDarkIdx}) must be < firstBrightIdx (${firstBrightIdx}) across entire ranged_barrage (arc + beams + crossbars)`,
            ).toBeLessThan(firstBrightIdx);
          }
        }
      }
    }
  });
});
