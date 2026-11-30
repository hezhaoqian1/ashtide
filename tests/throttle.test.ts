import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRETS } from '../src/data/turrets.ts';
import type { TurretDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_THROTTLE_TIER,
  DEFAULT_TURRET_SPEC,
  REDLINE_DAMAGE_BONUS,
  REDLINE_MAX_RATIO,
  REDLINE_MIN_RATIO,
  THROTTLE_TIERS,
  TOP_ENGAGE_Y,
  TURRET_X,
  clampThrottleTier,
  computeNetHeatPerSec,
  getThrottleTierSpec,
  isInRedlineZone,
} from '../src/sim/constants.ts';
import { createSimState, stepSim } from '../src/sim/engine.ts';
import { hashSimState } from '../src/sim/hash.ts';
import type {
  HitEvent,
  OverheatEvent,
  ThrottleChangeEvent,
  ThrottleTier,
  ThrottleTierSpec,
  TideConfig,
  TurretSpec,
} from '../src/sim/types.ts';
import {
  adaptSimEventsToRenderEvents,
  adaptSimStateToRenderSnapshot,
} from '../src/render/simAdapter.ts';

const { SimpleEmitter, MockSceneBase } = vi.hoisted(() => {
  type ListenerFn = (...args: unknown[]) => void;

  class HoistedEmitter {
    private readonly map = new Map<string, Set<ListenerFn>>();
    on(event: string, fn: ListenerFn): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    once(event: string, fn: ListenerFn): this {
      const wrapped: ListenerFn = (...args) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    off(event: string, fn: ListenerFn): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
    emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) fn(...args);
    }
    listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
    }
  }

  class HoistedKey extends HoistedEmitter {
    isDown = false;
  }

  class HoistedText {
    text: string;
    visible = true;
    alpha = 1;
    x: number;
    y: number;
    width = 80;
    style: { color: string } = { color: '#ffffff' };
    constructor(x: number, y: number, text: string) {
      this.x = x;
      this.y = y;
      this.text = text;
    }
    setOrigin(): this { return this; }
    setDepth(): this { return this; }
    setScrollFactor(): this { return this; }
    setVisible(v: boolean): this { this.visible = v; return this; }
    setAlpha(a: number): this { this.alpha = a; return this; }
    setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    setScale(): this { return this; }
    setResolution(): this { return this; }
    setText(t: string): this { this.text = t; return this; }
    setColor(c: string): this { this.style.color = c; return this; }
    setStyle(): this { return this; }
    setWordWrapWidth(): this { return this; }
    destroy(): void {}
  }

  class HoistedGraphics {
    clear(): this { return this; }
    setDepth(): this { return this; }
    setScrollFactor(): this { return this; }
    fillStyle(): this { return this; }
    lineStyle(): this { return this; }
    fillRect(): this { return this; }
    strokeRect(): this { return this; }
    beginPath(): this { return this; }
    moveTo(): this { return this; }
    lineTo(): this { return this; }
    closePath(): this { return this; }
    fillPath(): this { return this; }
    strokePath(): this { return this; }
    fillPoints(): this { return this; }
    strokePoints(): this { return this; }
    generateTexture(): this { return this; }
    destroy(): void {}
  }

  class HoistedSceneBase {
    readonly events = new HoistedEmitter();
    readonly scale = Object.assign(new HoistedEmitter(), {
      width: 540,
      height: 960,
      displaySize: { width: 540, height: 960 },
    });
    readonly keysByCode = new Map<number, HoistedKey>();
    readonly canvasListeners = new Map<string, Set<ListenerFn>>();
    readonly game = {
      canvas: {
        clientWidth: 540,
        clientHeight: 960,
        addEventListener: (type: string, fn: ListenerFn): void => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: ListenerFn): void => {
          this.canvasListeners.get(type)?.delete(fn);
        },
        dispatch: (type: string, ev: unknown): void => {
          const set = this.canvasListeners.get(type);
          if (!set) return;
          for (const fn of [...set]) fn(ev);
        },
      },
    };
    readonly input = Object.assign(new HoistedEmitter(), {
      keyboard: {
        addKey: (code: number): HoistedKey => {
          const existing = this.keysByCode.get(code);
          if (existing) return existing;
          const k = new HoistedKey();
          this.keysByCode.set(code, k);
          return k;
        },
      },
      mouse: { disableContextMenu: () => {} },
    });
    readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setScroll: () => {},
        setViewport: () => {},
        setZoom: () => {},
        centerOn: () => {},
      },
    };
    readonly textures = {
      existing: new Set<string>(),
      exists(k: string): boolean { return this.existing.has(k); },
    };
    readonly add = {
      graphics: (): HoistedGraphics => {
        const g = new HoistedGraphics();
        const origGen = g.generateTexture.bind(g);
        g.generateTexture = ((key: string) => {
          this.textures.existing.add(key);
          return origGen();
        }) as () => HoistedGraphics;
        return g;
      },
      text: (x: number, y: number, text: string): HoistedText => new HoistedText(x, y, text),
      image: () => ({ setOrigin: () => ({ setDepth: () => ({ destroy: () => {} }) }), destroy: () => {} }),
    };
    constructor(_key?: string) {}
  }

  return { SimpleEmitter: HoistedEmitter, MockSceneBase: HoistedSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          Q: 81,
          E: 69,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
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
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

function toTurretSpec(def: TurretDef): TurretSpec {
  const s = def.stats;
  return {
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

function makeDummyTideProvider(hp = 100_000): (tide: number) => TideConfig {
  return (tide) => ({
    tide,
    name: `测试第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [
      {
        spec: { ...DEFAULT_ASHER_SPEC, maxHp: hp, speed: 0, armor: 0, maxShield: 0 },
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

describe('Net-Heat 4-tier manual fire-rate throttle & 70%~90% redline zone', () => {
  it('exposes valid 4-tier table, clamping, custom table override hook, and net-heat <= 0 at Tier 0 across ALL 7 turrets', () => {
    expect(THROTTLE_TIERS.map((t) => t.label)).toEqual(['省热', '标准', '急射', '超频']);
    expect(clampThrottleTier(-5)).toBe(0);
    expect(clampThrottleTier(9)).toBe(3);
    expect(clampThrottleTier(Number.NaN)).toBe(DEFAULT_THROTTLE_TIER);

    const customTable: readonly ThrottleTierSpec[] = [
      { tier: 0, id: 'cool', label: '自定义低', fireRateMult: 0.5, heatPerShotMult: 0.5 },
      { tier: 1, id: 'standard', label: '自定义中', fireRateMult: 1, heatPerShotMult: 1 },
      { tier: 2, id: 'rapid', label: '自定义急', fireRateMult: 1.3, heatPerShotMult: 1.3 },
      { tier: 3, id: 'overclock', label: '自定义超', fireRateMult: 1.6, heatPerShotMult: 2.0 },
    ];
    expect(getThrottleTierSpec(2, customTable).label).toBe('自定义急');

    const allSpecs: readonly TurretSpec[] = [DEFAULT_TURRET_SPEC, ...TURRETS.map(toTurretSpec)];
    for (const spec of allSpecs) {
      // Tier 0 (省热) must have net heat/sec <= 0 and sustain 60s continuous fire with 0 overheats
      expect(computeNetHeatPerSec(spec, 0)).toBeLessThanOrEqual(0);
      expect(computeNetHeatPerSec(spec, 1)).toBeGreaterThan(0);
      expect(computeNetHeatPerSec(spec, 3)).toBeGreaterThan(computeNetHeatPerSec(spec, 2));

      const coolState = createSimState(401, {
        turretSpec: spec,
        enableUpgrades: false,
        tideProvider: makeDummyTideProvider(),
      });
      for (let t = 0; t < 3600; t += 1) {
        stepSim(coolState, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
      }
      expect(coolState.turret.overheated).toBe(false);
      expect(coolState.turret.shotsFired).toBeGreaterThan(30);

      // Tier 3 (超频) must climb into overheat quickly (~1.2s - 3.5s)
      const ocState = createSimState(402, {
        turretSpec: spec,
        enableUpgrades: false,
        tideProvider: makeDummyTideProvider(),
      });
      let ohTick = -1;
      for (let t = 0; t < 260; t += 1) {
        const evs = stepSim(ocState, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 3 });
        if (evs.some((e): e is OverheatEvent => e.type === 'overheat' && e.entered)) {
          ohTick = ocState.tick;
          break;
        }
      }
      expect(ohTick).toBeGreaterThan(40);
      expect(ohTick).toBeLessThan(240);
    }
  });

  it('applies exact REDLINE_DAMAGE_BONUS inside [70%, 90%] only when not overheated and preserves cease-fire & overheat lockout cooling', () => {
    expect(isInRedlineZone(69.9, 100, false)).toBe(false);
    expect(isInRedlineZone(70.0, 100, false)).toBe(true);
    expect(isInRedlineZone(80.0, 100, false)).toBe(true);
    expect(isInRedlineZone(90.0, 100, false)).toBe(true);
    expect(isInRedlineZone(90.1, 100, false)).toBe(false);
    expect(isInRedlineZone(80.0, 100, true)).toBe(false);

    const fireOnceAtHeat = (initialHeat: number): number => {
      const state = createSimState(501, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 100,
          critChance: 0,
          spreadRad: 0,
          projectileSpeed: 2400,
          maxHeat: 100,
        },
        enableUpgrades: false,
        tideProvider: makeDummyTideProvider(5000),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      state.ashers[0]!.y = 400;
      state.turret.heat = initialHeat;
      for (let t = 0; t < 20; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit');
        if (hit) return hit.damage;
      }
      throw new Error('Expected hit');
    };

    expect(fireOnceAtHeat(69.5)).toBeCloseTo(100, 4);
    expect(fireOnceAtHeat(70.0)).toBeCloseTo(100 * (1 + REDLINE_DAMAGE_BONUS), 4);
    expect(fireOnceAtHeat(82.0)).toBeCloseTo(100 * (1 + REDLINE_DAMAGE_BONUS), 4);
    expect(fireOnceAtHeat(90.0)).toBeCloseTo(100 * (1 + REDLINE_DAMAGE_BONUS), 4);
    expect(fireOnceAtHeat(90.5)).toBeCloseTo(100, 4);

    // Projectiles carry deterministic inRedline flag for molten-gold tracer visual feedback
    const rlState = createSimState(503, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    const coldState = createSimState(503, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    rlState.turret.heat = 80;
    coldState.turret.heat = 20;
    stepSim(rlState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    stepSim(coldState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(rlState.projectiles[0]?.inRedline).toBe(true);
    expect(coldState.projectiles[0]?.inRedline).toBe(false);
    expect(adaptSimStateToRenderSnapshot(rlState).projectiles[0]?.inRedline).toBe(true);
    expect(adaptSimStateToRenderSnapshot(coldState).projectiles[0]?.inRedline).toBeUndefined();
    const rlHashBefore = hashSimState(rlState);
    rlState.projectiles[0]!.inRedline = false;
    expect(hashSimState(rlState)).not.toBe(rlHashBefore);

    // FireEvent.inRedline matches pre-shot Projectile.inRedline even across 70% / 90% boundary crossings
    const belowEdge = createSimState(504, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    belowEdge.turret.heat = 68.5; // +2.8 -> post-shot heatRatio >= 0.70, yet pre-shot is NOT redline
    const evBelow = stepSim(belowEdge, { aimX: TURRET_X, aimY: 200, holdFire: true });
    const fireBelow = evBelow.find((e) => e.type === 'fire');
    expect(belowEdge.projectiles[0]?.inRedline).toBe(false);
    expect(fireBelow?.type === 'fire' ? fireBelow.inRedline : undefined).toBe(false);

    const upperEdge = createSimState(505, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    upperEdge.turret.heat = 89.0; // +2.8 -> post-shot heatRatio > 0.90, yet pre-shot IS redline
    const evUpper = stepSim(upperEdge, { aimX: TURRET_X, aimY: 200, holdFire: true });
    const fireUpper = evUpper.find((e) => e.type === 'fire');
    expect(upperEdge.projectiles[0]?.inRedline).toBe(true);
    expect(fireUpper?.type === 'fire' ? fireUpper.inRedline : undefined).toBe(true);
    expect(adaptSimEventsToRenderEvents(evUpper, upperEdge).find((e) => e.type === 'fire')).toMatchObject({
      type: 'fire',
      inRedline: true,
    });

    // Cease-fire (Space / holdFire:false) cools faster than Tier 0 firing, and overheat lockout cools even faster via overheatCoolRate
    const pauseState = createSimState(502, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    const tier0State = createSimState(502, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    const lockState = createSimState(502, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    pauseState.turret.heat = 80;
    tier0State.turret.heat = 80;
    lockState.turret.heat = 100;
    lockState.turret.overheated = true;

    for (let t = 0; t < 30; t += 1) {
      stepSim(pauseState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      stepSim(tier0State, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
      stepSim(lockState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    }
    const pauseDrop = 80 - pauseState.turret.heat;
    const tier0Drop = 80 - tier0State.turret.heat;
    const lockDrop = 100 - lockState.turret.heat;
    expect(tier0Drop).toBeGreaterThan(2);
    expect(pauseDrop).toBeGreaterThan(tier0Drop);
    expect(lockDrop).toBeGreaterThan(pauseDrop * 2);
  });

  it('emits throttle_change events, hashes throttle fields deterministically, and forwards them via simAdapter', () => {
    const a = createSimState(601, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });
    const b = createSimState(601, { enableUpgrades: false, tideProvider: makeDummyTideProvider() });

    const hashDefault = hashSimState(a);
    const evsUp = stepSim(a, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleDelta: 1 });
    stepSim(b, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 2 });

    expect(a.turret.throttleTier).toBe(2);
    expect(a.turret.throttleLabel).toBe('急射');
    expect(hashSimState(a)).toBe(hashSimState(b));
    expect(hashSimState(a)).not.toBe(hashDefault);

    const changeEv = evsUp.find((e): e is ThrottleChangeEvent => e.type === 'throttle_change');
    expect(changeEv).toEqual({ type: 'throttle_change', tick: 1, tier: 2, prevTier: 1 });

    // Clamping at 3 emits no redundant throttle_change when already at 3
    stepSim(a, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleDelta: 5 });
    expect(a.turret.throttleTier).toBe(3);
    const noChange = stepSim(a, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleDelta: 1 });
    expect(noChange.some((e) => e.type === 'throttle_change')).toBe(false);

    // JSON round-trip preserves all throttle/redline fields & exact hash
    const cloned = JSON.parse(JSON.stringify(a));
    expect(hashSimState(cloned)).toBe(hashSimState(a));

    // Render adapter forwards turret throttle snapshot & throttle_change event
    const snap = adaptSimStateToRenderSnapshot(a);
    expect(snap.turret.throttleTier).toBe(3);
    expect(snap.turret.throttleLabel).toBe('超频');
    expect(snap.turret.redlineMinRatio).toBe(REDLINE_MIN_RATIO);
    expect(snap.turret.redlineMaxRatio).toBe(REDLINE_MAX_RATIO);
    expect(snap.turret.redlineDamageBonus).toBe(REDLINE_DAMAGE_BONUS);

    const renderEvs = adaptSimEventsToRenderEvents(evsUp, a);
    expect(renderEvs).toContainEqual({ type: 'throttle_change', tier: 2, prevTier: 1 });
  });

  it('proves Strategy C (贴线打 70%~90%) beats BOTH Always Tier 0 (省热) and Always Tier 3 (超频) on dense hordes', () => {
    const seeds = [1001, 1002, 1003, 1004, 1005, 1006];
    const runStrat = (mode: 'cool' | 'overclock' | 'redline') => {
      let sumTide = 0;
      let sumDps = 0;
      let sumOverheats = 0;
      for (const seed of seeds) {
        const state = createSimState(seed, { enableUpgrades: false, totalTides: 20 });
        let climbing = true;
        let dmg = 0;
        for (let tick = 0; tick < 60 * 480; tick += 1) {
          if (state.phase === 'victory' || state.phase === 'defeat') break;
          let aimX = TURRET_X;
          let aimY = 260;
          let bestY = -1;
          let hasTarget = false;
          for (const a of state.ashers) {
            if (a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y && a.y > bestY) {
              bestY = a.y;
              aimX = a.x;
              aimY = a.y;
              hasTarget = true;
            }
          }
          let tier: ThrottleTier = 1;
          let holdFire = hasTarget;
          if (mode === 'cool') {
            tier = 0;
          } else if (mode === 'overclock') {
            tier = 3;
          } else if (hasTarget) {
            const ratio = state.turret.heat / state.turret.spec.maxHeat;
            if (ratio >= 0.93) {
              climbing = false;
              tier = 0;
              holdFire = false;
            } else if (ratio < 0.70) {
              climbing = true;
              tier = 3;
            } else {
              if (ratio >= 0.87) climbing = false;
              else if (ratio <= 0.74) climbing = true;
              tier = climbing ? (ratio < 0.79 ? 2 : 1) : 0;
            }
          }
          const evs = stepSim(state, { aimX, aimY, holdFire, throttleTier: tier });
          for (const ev of evs) {
            if (ev.type === 'hit') dmg += ev.damage;
            else if (ev.type === 'overheat' && ev.entered) sumOverheats += 1;
          }
        }
        sumTide += state.tide;
        sumDps += dmg / Math.max(1, state.elapsedMs / 1000);
      }
      return {
        avgTide: sumTide / seeds.length,
        avgDps: sumDps / seeds.length,
        avgOverheats: sumOverheats / seeds.length,
      };
    };

    const stratCool = runStrat('cool');
    const stratOC = runStrat('overclock');
    const stratRedline = runStrat('redline');

    expect(stratRedline.avgTide).toBeGreaterThan(stratCool.avgTide + 2.5);
    expect(stratRedline.avgTide).toBeGreaterThan(stratOC.avgTide + 1.0);
    expect(stratRedline.avgDps).toBeGreaterThan(stratCool.avgDps * 1.45);
    expect(stratRedline.avgDps).toBeGreaterThan(stratOC.avgDps * 1.25);
    expect(stratRedline.avgOverheats).toBeLessThan(1);
    expect(stratOC.avgOverheats).toBeGreaterThan(30);
  }, 15_000);
});

describe('AshtideScene Q/E, mouse wheel, and bottom-bar [-]/[+] throttle inputs & teardown', () => {
  beforeEach(() => {
    const win = new SimpleEmitter();
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: win.on.bind(win),
      removeEventListener: win.off.bind(win),
    };
    const doc = new SimpleEmitter();
    (globalThis as unknown as { document: unknown }).document = {
      hidden: false,
      addEventListener: doc.on.bind(doc),
      removeEventListener: doc.off.bind(doc),
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
    delete (globalThis as unknown as { document?: unknown }).document;
  });

  it('switches throttle tiers via E/Q keys, canvas wheel, and bottom-bar [+]/[-] pills, ignores during upgrade, and removes wheel listener on SHUTDOWN', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as InstanceType<typeof MockSceneBase> & {
      sim: ReturnType<typeof createSimState>;
    };

    expect(s.sim.turret.throttleTier).toBe(1);
    expect(s.canvasListeners.get('wheel')?.size ?? 0).toBe(1);

    // E upshifts 1 -> 2 -> 3
    s.keysByCode.get(69)?.emit('down');
    scene.update(100, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);

    s.keysByCode.get(69)?.emit('down');
    scene.update(117, 16.67);
    expect(s.sim.turret.throttleTier).toBe(3);

    // Wheel down (deltaY > 0) downshifts 3 -> 2 and calls preventDefault()
    let prevented = false;
    s.game.canvas.dispatch('wheel', {
      deltaY: 120,
      preventDefault: () => { prevented = true; },
    });
    expect(prevented).toBe(true);
    scene.update(134, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);

    // Q downshifts 2 -> 1 -> 0
    s.keysByCode.get(81)?.emit('down');
    scene.update(151, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);

    s.keysByCode.get(81)?.emit('down');
    scene.update(168, 16.67);
    expect(s.sim.turret.throttleTier).toBe(0);

    // Bottom-bar [+] pill click (x=353, y=933) upshifts 0 -> 1
    s.input.emit('pointerdown', {
      x: 353,
      y: 933,
      button: 0,
      wasTouch: false,
      rightButtonDown: () => false,
      leftButtonDown: () => true,
    });
    scene.update(185, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);

    // Wheel up (deltaY < 0) upshifts 1 -> 2
    s.game.canvas.dispatch('wheel', {
      deltaY: -100,
      preventDefault: () => {},
    });
    scene.update(202, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);

    // Upgrade phase ignores wheel & Q/E inputs
    s.sim.phase = 'upgrade';
    let upgradePrevented = false;
    s.game.canvas.dispatch('wheel', {
      deltaY: 100,
      preventDefault: () => { upgradePrevented = true; },
    });
    s.keysByCode.get(81)?.emit('down');
    expect(upgradePrevented).toBe(false);
    expect(s.sim.turret.throttleTier).toBe(2);

    // Telemetry exposes throttle & redline state
    const telemetry = (globalThis as unknown as {
      window: { __ashtideTelemetry?: () => { turret: { throttleTier: number; throttleLabel: string } } };
    }).window.__ashtideTelemetry?.();
    expect(telemetry?.turret.throttleTier).toBe(2);
    expect(telemetry?.turret.throttleLabel).toBe('急射');

    // SHUTDOWN removes wheel listener cleanly (no memory leak)
    s.events.emit('shutdown');
    expect(s.canvasListeners.get('wheel')?.size ?? 0).toBe(0);
  });

  it('[Audit P1-1] proportionally rescales pending turret.fireCooldown on throttle upshift & downshift without Q/E fire-rate exploit', () => {
    // Slow heavy cannon (fireRate: 1.2): Tier 0 period = 1/(1.2*0.65) = 1.282s; Tier 3 period = 1/(1.2*1.55) = 0.5376s
    const state = createSimState(701, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'ridgebreaker',
        name: '断脊',
        fireRate: 1.2,
        heatPerShot: 22,
        coolRate: 17.6,
        maxHeat: 100,
      },
      enableUpgrades: false,
      tideProvider: makeDummyTideProvider(),
    });
    // Tick 1: fire at Tier 0 -> sets cooldown ~1.282s
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(state.turret.shotsFired).toBe(1);
    const cdAfterShot = state.turret.fireCooldown;
    expect(cdAfterShot).toBeGreaterThan(1.2);

    // Tick 2: immediately upshift to Tier 3 -> remaining cooldown must rescale proportionally (~0.53s, NOT stuck at ~1.26s)
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 3 });
    expect(state.turret.fireCooldown).toBeLessThan(0.6);

    // Symmetric downshift back to Tier 0 rescales cooldown upward so Q/E spam cannot exceed Tier 3 cadence
    const cdAtTier3 = state.turret.fireCooldown;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(state.turret.fireCooldown).toBeGreaterThan(cdAtTier3 * 2.1);
  });

  it('[Audit Defect 3] blocks T0-fire / T3-cooldown heat-bypass exploit on DEFAULT_TURRET_SPEC and ashrain without double-charging on 0->3->0->3', () => {
    const ashrainDef = TURRETS.find((t) => t.id === 'ashrain')!;
    const specs: readonly TurretSpec[] = [DEFAULT_TURRET_SPEC, toTurretSpec(ashrainDef)];
    const t0Mult = getThrottleTierSpec(0).fireRateMult;
    const t3Mult = getThrottleTierSpec(3).fireRateMult;
    const FIXED_DT = 1 / 60;

    for (const spec of specs) {
      const constT2 = createSimState(801, {
        turretSpec: spec,
        enableUpgrades: false,
        tideProvider: makeDummyTideProvider(1_000_000),
      });
      const constT3 = createSimState(801, {
        turretSpec: spec,
        enableUpgrades: false,
        tideProvider: makeDummyTideProvider(1_000_000),
      });
      const exploit = createSimState(801, {
        turretSpec: spec,
        enableUpgrades: false,
        tideProvider: makeDummyTideProvider(1_000_000),
      });

      let constT3Overheats = 0;
      let constT3FirstOhTick = -1;
      let constT3ActiveTicks = 0;
      let exploitOverheats = 0;
      let exploitFirstOhTick = -1;
      let exploitActiveTicks = 0;

      for (let tick = 0; tick < 600; tick += 1) {
        stepSim(constT2, {
          aimX: TURRET_X,
          aimY: 200,
          holdFire: true,
          throttleTier: 2,
        });

        if (!constT3.turret.overheated) {
          constT3ActiveTicks += 1;
        }
        const evT3 = stepSim(constT3, {
          aimX: TURRET_X,
          aimY: 200,
          holdFire: true,
          throttleTier: 3,
        });
        if (evT3.some((e): e is OverheatEvent => e.type === 'overheat' && e.entered)) {
          constT3Overheats += 1;
          if (constT3FirstOhTick < 0) {
            constT3FirstOhTick = constT3.tick;
          }
        }

        // Exploit attempt: drop to Tier 0 whenever approaching shot ready so EVERY shot fires at Tier 0 (0.45x heat),
        // then immediately shift to Tier 3 on cooldown ticks to shrink fireCooldown by 0.65 / 1.55!
        if (!exploit.turret.overheated) {
          exploitActiveTicks += 1;
        }
        const curMult = getThrottleTierSpec(exploit.turret.throttleTier).fireRateMult;
        const cdIfT0 = exploit.turret.fireCooldown * (curMult / t0Mult);
        const exploitTier: ThrottleTier =
          !exploit.turret.overheated &&
          (exploit.turret.fireCooldown <= FIXED_DT + 1e-9 || cdIfT0 <= FIXED_DT + 1e-9)
            ? 0
            : 3;
        const evExp = stepSim(exploit, {
          aimX: TURRET_X,
          aimY: 200,
          holdFire: true,
          throttleTier: exploitTier,
        });
        if (evExp.some((e): e is OverheatEvent => e.type === 'overheat' && e.entered)) {
          exploitOverheats += 1;
          if (exploitFirstOhTick < 0) {
            exploitFirstOhTick = exploit.tick;
          }
        }
      }

      const constT3ActiveRate = constT3.turret.shotsFired / (constT3ActiveTicks / 60);
      const exploitActiveRate = exploit.turret.shotsFired / (exploitActiveTicks / 60);
      // Exploit can NO LONGER beat constant tiers with 0 overheats (before fix: 100 shots vs T3=64 / T2=81 with 0 overheats!)
      expect(
        exploit.turret.shotsFired,
        `${spec.id}: exploit shots=${exploit.turret.shotsFired} vs T2=${constT2.turret.shotsFired}, T3=${constT3.turret.shotsFired} (overheats ${exploitOverheats} vs ${constT3Overheats})`,
      ).toBeLessThanOrEqual(constT2.turret.shotsFired);
      expect(exploitActiveRate).toBeLessThanOrEqual(constT3ActiveRate + 0.05);
      expect(
        exploitOverheats,
        `${spec.id}: exploit dodged overheating (${exploitOverheats} vs constT3 ${constT3Overheats})`,
      ).toBeGreaterThanOrEqual(constT3Overheats - 1);
      expect(exploitOverheats).toBeGreaterThanOrEqual(2);
      expect(exploitFirstOhTick).toBeGreaterThan(0);
      expect(exploitFirstOhTick).toBeLessThanOrEqual(Math.round(constT3FirstOhTick * 1.4));
    }

    // Verify 0 -> 3 -> 0 -> 3 toggling during a single shot cooldown NEVER double-charges heat
    const noDoubleState = createSimState(802, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: 1.0,
        heatPerShot: 20,
        coolRate: 0,
        maxHeat: 100,
      },
      enableUpgrades: false,
      tideProvider: makeDummyTideProvider(),
    });
    // Tick 1: fire 1 shot at Tier 0 -> heat = 20 * 0.45 = 9.0, fireCooldown = 1 / 0.65 = 1.538s
    stepSim(noDoubleState, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(noDoubleState.turret.shotsFired).toBe(1);
    expect(noDoubleState.turret.heat).toBeCloseTo(9.0, 5);
    // Tick 2: upshift 0 -> 3 -> pays (1.9 - 0.45) * 20 * 1.0 = +29.0 -> total 38.0 (exact T3 shot heat)
    stepSim(noDoubleState, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 3 });
    expect(noDoubleState.turret.heat).toBeCloseTo(38.0, 4);
    expect(noDoubleState.turret.fireCooldown).toBeGreaterThan(0.5);
    const hashAfterPaid = hashSimState(noDoubleState);
    // Tick 3: downshift 3 -> 0 (free)
    stepSim(noDoubleState, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
    expect(noDoubleState.turret.heat).toBeCloseTo(38.0, 4);
    expect(hashSimState(noDoubleState)).not.toBe(hashAfterPaid);
    // Tick 4: upshift 0 -> 3 again -> MUST NOT double-charge (heat stays 38.0!)
    stepSim(noDoubleState, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 3 });
    expect(noDoubleState.turret.heat).toBeCloseTo(38.0, 4);
    // Unused t3Mult sanity
    expect(t3Mult).toBeGreaterThan(t0Mult);
  });

  it('[Audit Defect 3 — CodeReviewer P1] throttle-surcharge overheat entry tick neither cools heat nor decrements extraLockTicks on the entry tick', () => {
    const state = createSimState(803, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: 1.0,
        heatPerShot: 20,
        coolRate: 0,
        overheatCoolRate: 46,
        maxHeat: 100,
      },
      enableUpgrades: false,
      tideProvider: makeDummyTideProvider(),
    });
    // Fire 1 shot at Tier 0 -> heat = 9.0, fireCooldown = 1 / 0.65
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    expect(state.turret.overheated).toBe(false);
    // Raise heat right below maxHeat so 0 -> 3 surcharge (+29.0) triggers overheat on this tick
    state.turret.heat = 95;
    state.cardMods.overheatExtraLockSec = 0.5; // 30 ticks

    const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 3 });
    expect(events.some((e): e is OverheatEvent => e.type === 'overheat' && e.entered)).toBe(true);
    expect(state.turret.overheated).toBe(true);
    // Entry tick must keep full heat = 100 and full extra lock ticks = 30 (no premature decrement on entry tick!)
    expect(state.turret.heat).toBe(100);
    expect(state.turret.overheatExtraLockTicks).toBe(30);

    // Next tick DOES decrement extraLockTicks from 30 -> 29
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 3 });
    expect(state.turret.overheatExtraLockTicks).toBe(29);
    expect(state.turret.heat).toBe(100);

    // Also verify without extraLockSec: heat stays exactly 100 on entry tick, then cools by 46/60 on next tick
    const noExtra = createSimState(804, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        fireRate: 1.0,
        heatPerShot: 20,
        coolRate: 0,
        overheatCoolRate: 46,
        maxHeat: 100,
      },
      enableUpgrades: false,
      tideProvider: makeDummyTideProvider(),
    });
    stepSim(noExtra, { aimX: TURRET_X, aimY: 200, holdFire: true, throttleTier: 0 });
    noExtra.turret.heat = 95;
    const ev2 = stepSim(noExtra, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 3 });
    expect(ev2.some((e): e is OverheatEvent => e.type === 'overheat' && e.entered)).toBe(true);
    expect(noExtra.turret.overheated).toBe(true);
    expect(noExtra.turret.heat).toBe(100);
    stepSim(noExtra, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 3 });
    expect(noExtra.turret.heat).toBeCloseTo(100 - 46 / 60, 5);
  });
});
