import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_IMPLEMENTED_UPGRADE_CARDS } from '../src/sim/upgrades.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getBossEngageY,
  stepSim,
  type Asher,
  type SimState,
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
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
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
    public setColor(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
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
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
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
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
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
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneInternals {
  sim: SimState;
  events: { emit(ev: string): void };
  heatStatusLabel: { text: string };
  overheatReticleLabel: { text: string; visible: boolean };
  pointerDownRight: boolean;
  pointerDownLeft: boolean;
  heatFlareHudTagBossId: number;
  heatFlareHudTagHoldCode: number;
  hitFlashController: {
    trigger(targetId: string, hardness: number, armorMitigated?: boolean): number;
    getFlashState(targetId: string): { active: boolean; alpha: number; suppressedStrobe: boolean };
    globalBrightCooldownRemainingMs: number;
    reset(preserveCooldown?: boolean): void;
  };
  startNewRun(seed?: number): void;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number, strobeDtMs?: number, strictDtMs?: number): void;
  renderHud(): void;
  renderWorld(alpha?: number): void;
  enterBossIntroPhase(): void;
  resolveBossHeatFlareAdd(boss: Asher | null): number;
  findActiveHeatFlareBoss(): Asher | null;
  resolveDisplayedHeatFlareTagCode(
    boss: Asher | null,
    turret: SimState['turret'] | undefined,
    flareHeatAdd: number,
  ): 4 | 9 | 10;
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9001,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'armored',
    isBoss: true,
    tidebringerId: 'tidebringer-ashencrown',
    formIndex: 1,
    entranceComplete: true,
    x: TURRET_X,
    y: 260,
    vx: 0,
    vy: 0,
    speed: 24,
    radius: 44,
    hp: 3000,
    maxHp: 3000,
    shield: 0,
    maxShield: 0,
    hardness: 0.4,
    armor: 0.4,
    kbResist: 0.8,
    contactDamage: 24,
    reward: 80,
    hitFlashMs: 0,
    telegraphKind: 'heat_flare',
    telegraphTicksLeft: 45,
    ...overrides,
  };
}

describe('Core #125: R73-FEEL-1, R54-1 QA Telemetry, R45-F4 Engine Fixes, R81-D5 & R78-D6', () => {
  let activeScenes: AshtideScene[] = [];

  beforeEach(() => {
    activeScenes = [];
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    for (const sc of activeScenes) {
      (sc as unknown as SceneInternals).events.emit('shutdown');
    }
    vi.restoreAllMocks();
  });

  it('[R73-FEEL-1] disambiguates overheat reticle unlock countdown (待冷 XX%) from bottom HUD barrel heat (过热锁定 YY%)', () => {
    const scene = new AshtideScene();
    activeScenes.push(scene);
    scene.create();
    const s = scene as unknown as SceneInternals;
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.overheatExtraLockTicks = 0;
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100, overheatUnlockRatio: 0.25 };
    s.sim.turret.heat = 74;
    s.renderHud();
    s.renderWorld(1);

    expect(s.heatStatusLabel.text).toContain('过热锁定 74%');
    expect(s.overheatReticleLabel.visible).toBe(true);
    // coolProgress = (0.74 - 0.25) / 0.75 = 65.33% -> quantized 2%-step 64%, labeled 待冷 64% (NOT 过热 64%)
    expect(s.overheatReticleLabel.text).toBe('待冷 64%');
    expect(s.overheatReticleLabel.text).not.toContain('过热');
  });

  it('[R54-1 · @tide-qa] exposes turret.shotsFired and asher telegraphTicksLeft / eliteAffix / snareTicksLeft in __ashtideTelemetry()', () => {
    const scene = new AshtideScene();
    activeScenes.push(scene);
    scene.create();
    const s = scene as unknown as SceneInternals;
    s.sim.phase = 'combat';
    s.sim.turret.shotsFired = 42;
    const elite: Asher = {
      id: 7001,
      kind: 'ember-spitter',
      name: '裂核·吐烬',
      archetype: 'spitter',
      isBoss: false,
      formIndex: 0,
      x: TURRET_X - 40,
      y: 340,
      vx: 0,
      vy: 0,
      speed: 30,
      radius: 14,
      hp: 50,
      maxHp: 50,
      shield: 21,
      maxShield: 21,
      hardness: 0.4,
      armor: 0.4,
      kbResist: 0.35,
      contactDamage: 10,
      reward: 12,
      hitFlashMs: 0,
      eliteAffix: 'fission',
      snareTicksLeft: 78,
      telegraphTicksLeft: 0,
    };
    const boss = makeBoss({ id: 7002, telegraphTicksLeft: 33, snareTicksLeft: 12 });
    const plain: Asher = {
      id: 7003,
      kind: 'ash-dragger',
      name: '拖灰',
      archetype: 'crawler',
      isBoss: false,
      formIndex: 0,
      x: TURRET_X + 60,
      y: 420,
      vx: 0,
      vy: 0,
      speed: 28,
      radius: 12,
      hp: 30,
      maxHp: 30,
      shield: 0,
      maxShield: 0,
      hardness: 0,
      armor: 0,
      kbResist: 0,
      contactDamage: 8,
      reward: 5,
      hitFlashMs: 0,
    };
    s.sim.ashers = [elite, boss, plain];

    const win = (globalThis as unknown as {
      window: {
        __ashtideTelemetry?: () => {
          turret: { shotsFired?: number };
          ashers: Array<{
            id: number;
            telegraphTicksLeft?: number;
            eliteAffix?: string | null;
            snareTicksLeft?: number;
          }>;
        };
      };
    }).window;
    expect(typeof win.__ashtideTelemetry).toBe('function');
    const snap = win.__ashtideTelemetry!();
    expect(snap.turret.shotsFired).toBe(42);

    const tElite = snap.ashers.find((a) => a.id === 7001)!;
    const tBoss = snap.ashers.find((a) => a.id === 7002)!;
    const tPlain = snap.ashers.find((a) => a.id === 7003)!;
    expect(tElite.eliteAffix).toBe('fission');
    expect(tElite.snareTicksLeft).toBe(78);
    expect(tElite.telegraphTicksLeft).toBe(0);
    expect(tBoss.telegraphTicksLeft).toBe(33);
    expect(tBoss.snareTicksLeft).toBe(12);
    expect(tBoss.eliteAffix).toBeNull();
    expect(tPlain.telegraphTicksLeft).toBe(0);
    expect(tPlain.eliteAffix).toBeNull();
    expect(tPlain.snareTicksLeft).toBe(0);
  });

  it('[R81-D5] guards resolveBossHeatFlareAdd & HUD tag against entering, phaseTransition, and staggered bosses and switches cleanly in dual-Boss', () => {
    const scene = new AshtideScene();
    activeScenes.push(scene);
    scene.create();
    const s = scene as unknown as SceneInternals;
    s.sim.phase = 'combat';

    const enteringBoss = makeBoss({ id: 9101, entranceComplete: false, y: 120 });
    const transitioningBoss = makeBoss({ id: 9102, phaseTransitionTicks: 20 });
    const staggeredBoss = makeBoss({ id: 9103, chargeInterruptStaggerTicks: 18 });
    const liveBoss = makeBoss({ id: 9104, entranceComplete: true, y: 260, telegraphTicksLeft: 40 });

    expect(s.resolveBossHeatFlareAdd(enteringBoss)).toBe(0);
    expect(s.resolveBossHeatFlareAdd(transitioningBoss)).toBe(0);
    expect(s.resolveBossHeatFlareAdd(staggeredBoss)).toBe(0);
    expect(s.resolveBossHeatFlareAdd(liveBoss)).toBeGreaterThan(0);

    // Direct call to resolveDisplayedHeatFlareTagCode also returns 4 (inactive) on entering/transition/stagger
    s.sim.turret.overheated = false;
    s.sim.turret.shotsFired = 1;
    s.sim.turret.recoil = 0;
    s.sim.turret.fireCooldown = 0;
    expect(s.resolveDisplayedHeatFlareTagCode(enteringBoss, s.sim.turret, 18)).toBe(4);
    expect(s.resolveDisplayedHeatFlareTagCode(transitioningBoss, s.sim.turret, 18)).toBe(4);
    expect(s.resolveDisplayedHeatFlareTagCode(staggeredBoss, s.sim.turret, 18)).toBe(4);

    // Dual-Boss: Boss A is staggered while Boss B is actively telegraphing heat_flare -> selects Boss B cleanly
    s.sim.ashers = [staggeredBoss, liveBoss];
    expect(s.findActiveHeatFlareBoss()?.id).toBe(9104);
    expect(s.resolveDisplayedHeatFlareTagCode(liveBoss, s.sim.turret, 18)).toBe(9);
    expect(s.heatFlareHudTagBossId).toBe(9104);
  });

  it('[R78-D6] clears pointerDownRight on enterBossIntroPhase so releasing RMB during boss_intro never jams manual cooling', () => {
    const scene = new AshtideScene();
    activeScenes.push(scene);
    scene.create();
    const s = scene as unknown as SceneInternals;
    s.sim.phase = 'combat';
    s.pointerDownLeft = true;
    s.pointerDownRight = true;

    s.enterBossIntroPhase();

    expect(s.pointerDownLeft).toBe(false);
    expect(s.pointerDownRight).toBe(false);
  });

  it('[R45-F4 · @tide-boss] respects getBossEngageY(boss)=174 for T20 Live Law Badge in compact custom world wall-clamp knockback unstacking', () => {
    const state = createSimState(125045);
    state.phase = 'combat';
    state.tide = 20;
    state.tideState.pendingSpawns = [];
    // Compact custom world where wallEdgeCapY (defenseLineY - r = 186) is close to Live Law Badge floor (174 vs stale 152)
    state.world = {
      ...state.world,
      roadLeft: ROAD_LEFT,
      roadRight: ROAD_RIGHT,
      defenseLineY: 230,
    };
    const ashencrown = makeBoss({
      id: 9201,
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 2,
      x: TURRET_X,
      y: 224, // > wallEdgeCapY (186) so isWallClamped === true
      radius: 44,
      kbResist: 0,
      speed: 0,
      vy: 0,
      telegraphKind: undefined,
      telegraphTicksLeft: 0,
    });
    // Place an un-knockbacked stationary blocker at wallEdgeCapY so wall-clamp unstacking sweeps upward toward unstackFloorY
    const blocker = makeBoss({
      id: 9202,
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 1,
      x: TURRET_X,
      y: 186,
      radius: 44,
      kbResist: 1,
      speed: 0,
      vy: 0,
      telegraphKind: undefined,
      telegraphTicksLeft: 0,
    });
    const lawFloorY = getBossEngageY(ashencrown);
    expect(lawFloorY).toBe(174);

    state.ashers = [blocker, ashencrown];
    // Give turret a high-knockback shot aimed directly at ashencrown at y=224 (turretY=860 -> 636px -> need speed >= 45_000)
    state.turret.spec = {
      ...state.turret.spec,
      damage: 10,
      knockback: 28,
      projectileSpeed: 60_000,
      pierce: 0,
      spreadRad: 0,
    };
    state.turret.fireCooldown = 0;
    const events = stepSim(state, { aimX: TURRET_X, aimY: 224, holdFire: true });
    expect(events.some((e) => e.type === 'hit' && e.targetId === ashencrown.id)).toBe(true);
    // Must NEVER be pushed above Live Law Badge floor (174) down into 152..173
    expect(ashencrown.y).toBeGreaterThanOrEqual(lawFloorY);
  });

  it('[R45-F4 · @tide-boss] refreshes boss preMoveYScratch when boss melee triggers #50 bulwark_slam self-knockback', () => {
    const state = createSimState(125046);
    state.phase = 'combat';
    state.tide = 10;
    state.tideState.pendingSpawns = [];
    expect(applyUpgradeCard(state, 'survival-kinetic-bulwark-slam', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
    state.cardMods.ventBarrierHp = 36;
    state.cardMods.ventBarrierMax = 36;

    // Boss perched at defenseLineY ready to melee and trigger #50 bulwark_slam self-knockback
    const boss = makeBoss({
      id: 9301,
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 1,
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      radius: 44,
      kbResist: 0,
      speed: 24,
      vy: 0,
      contactDamage: 24,
      meleeAttackIntervalTicks: 60,
      meleeAttackCooldownTicks: 1,
      stopRange: undefined,
      telegraphKind: undefined,
      telegraphTicksLeft: 0,
    });
    // Place a stationary unit directly in boss's post-knockback landing zone so separateMovingAshers
    // evaluates against refreshed preMoveYScratch (stale DEFENSE_LINE_Y would pull boss back down)
    const blocker: Asher = {
      id: 9302,
      kind: 'ember-spitter',
      name: '烬吐',
      archetype: 'spitter',
      isBoss: false,
      formIndex: 0,
      x: TURRET_X + 4,
      y: DEFENSE_LINE_Y - 56,
      vx: 0,
      vy: 0,
      speed: 24,
      radius: 14,
      hp: 200,
      maxHp: 200,
      shield: 0,
      maxShield: 0,
      hardness: 0,
      armor: 0,
      kbResist: 1,
      contactDamage: 8,
      reward: 5,
      hitFlashMs: 0,
      stopRange: 56,
      rangedAttackIntervalTicks: 120,
      rangedCooldownTicks: 60,
    };
    state.ashers = [blocker, boss];
    const preY = boss.y;
    const events = stepSim(state, { aimX: TURRET_X, aimY: 300, holdFire: false });
    expect(events.some((e) => e.type === 'bulwark_slam')).toBe(true);
    // Boss was pushed back upward by #50 bulwark_slam and must remain clearly separated from defense line
    expect(boss.y).toBeLessThan(preY - 10);
  });

  it('[R87-D1 / DEF-4 · P1] preserves HitFlashController 340ms bright cooldown across startNewRun/enterUpgradePhase/freezeEndPhaseVisuals, drains on non-combat wall-clock, and zeroes on shutdown()', () => {
    const scene = new AshtideScene();
    activeScenes.push(scene);
    scene.create();
    const s = scene as unknown as SceneInternals;
    s.sim.phase = 'combat';

    s.hitFlashController.trigger('e1', 0.8, true);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeCloseTo(340, 1);

    s.startNewRun(125871);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeCloseTo(340, 1);
    s.hitFlashController.trigger('e2', 0.8, true);
    expect(s.hitFlashController.getFlashState('e2').suppressedStrobe).toBe(true);

    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeCloseTo(340, 1);
    s.updateVisualEffects(100, 0, 0, 100, 100);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeCloseTo(240, 1);
    s.updateVisualEffects(100, 0, 0, 100, Number.NaN);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeCloseTo(240, 1);
    s.updateVisualEffects(250, 0, 0, 250, 250);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBe(0);

    s.hitFlashController.trigger('e3', 0.8, true);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeCloseTo(340, 1);
    s.sim.phase = 'defeat';
    s.freezeEndPhaseVisuals();
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeCloseTo(340, 1);

    s.events.emit('shutdown');
    activeScenes = activeScenes.filter((sc) => sc !== scene);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBe(0);
  });

  it('[R89-D3 · P2] clears bossEscortAuraPool and suppressedTetherBreakAudioEventsScratch on shutdown()', () => {
    const scene = new AshtideScene();
    activeScenes.push(scene);
    scene.create();
    const s = scene as unknown as SceneInternals & {
      bossEscortAuraPool: unknown[];
      suppressedTetherBreakAudioEventsScratch: unknown[];
    };
    s.bossEscortAuraPool.push({ x: 270, y: 320, radius: 180, kind: 'ironspine' });
    s.suppressedTetherBreakAudioEventsScratch.push({ type: 'boss_ability', tick: 1 });
    expect(s.bossEscortAuraPool.length).toBeGreaterThan(0);
    expect(s.suppressedTetherBreakAudioEventsScratch.length).toBeGreaterThan(0);

    s.events.emit('shutdown');
    activeScenes = activeScenes.filter((sc) => sc !== scene);
    expect(s.bossEscortAuraPool.length).toBe(0);
    expect(s.suppressedTetherBreakAudioEventsScratch.length).toBe(0);
  });
});
